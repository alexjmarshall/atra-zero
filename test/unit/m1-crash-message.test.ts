// M1.25o: the existing M1.12 message and ledger-only refusal fixtures,
// exercised through the shared harness, actual opening, writer and desk.
// The table is the existing independent scripted outbox. The small R slice
// constructs the canonical commits and wire answers from its own transitions
// on the same schedule; it does not call engine writers or receipt renderers.
import { deepStrictEqual, equal, ok, rejects } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { extractNarrowings, type BookEntry, type Reader } from '../../src/core/audience.ts';
import { correctionOperation, type CorrectionBook } from '../../src/core/corrections.ts';
import { openEngine, type Life } from '../../src/core/engine-opening.ts';
import { admitGenesis, playSecrets } from '../../src/core/genesis.ts';
import { messageOperations, type MessageBook } from '../../src/core/messages.ts';
import { buildRelease, type Bundle } from '../../src/core/opening.ts';
import type { Item } from '../../src/core/order.ts';
import { WriteFailed, type Store, type StoredCommit } from '../../src/core/ports/store.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, EngineFault } from '../../src/core/writer.ts';
import { boundaries, continuation, coverageTable, faultsAt, reached } from '../oracles/m1-crash-matrix.ts';
import { canonical } from '../oracles/written-ack-vectors.ts';
import { Harness, type Fault, type Party, type Ports, type Schedule } from '../support/harness.ts';
import { outbox, type Item as OutboxItem } from '../support/harness-parties.ts';
import { play, type Outcome } from '../support/harness-runs.ts';
import { playGenesis } from '../support/play-genesis.ts';
import { heldBy } from '../support/held-state.ts';

const GENESIS = playGenesis('M1.25o message');
const SCHEMAS = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const RELEASE = 'ab'.repeat(32);
const SENDER = { party: 'relay', campaign: 'p05', player: 'lienhart' } as const satisfies Sender;
const TOKEN = 'matrix-message-0001';
const FICTION = { day: '1495-09-16', minute: 600 };
const TEXT = 'I pay "Kirchner".';
const STEWARD = { party: 'steward', campaign: 'p05' } as const satisfies Sender;
const stewardReader = { role: 'steward', player: 'alex', character: 'lienhart' } as const;
const characterOf = (p: string) => p === SENDER.player ? 'hans' : p === 'alex' ? 'lienhart' : undefined;
const reader: Reader = { role: 'player', player: SENDER.player, character: 'hans' };
const release = buildRelease(SCHEMAS, { characterOf, readerOf: sender => sender.party === 'steward' ? stewardReader : reader, readOptions: () => ({}) });
const bundle: Bundle = { current: RELEASE, release: id => id === RELEASE ? release : undefined };

type Case = 'message' | 'refusal' | 'correction' | 'session';
/** The one release; nothing here begins a next, fight or turn, so phase 2 owes no write (Part 8 §9). */
const OPENINGS = { release: () => RELEASE };
/** The platform's journal: it outlives every engine. Each session anchored, and each answer handed out, in order. */
type Journal = ({ readonly anchor: number } | { readonly answered: string })[];
const day = { day: FICTION.day };
const source = { kind: 'shown', writer: 'narrator', class: 'patent',
  audience: { present: [{ who: 'lienhart' }, { who: 'barbara' }] },
  fiction: day, scene: null, payload: { text: 'A sack.' } } as const;
const seedWritten = '2026-12-07T20:54:00Z';
const fixture = (kind: Case) => ({ token: TOKEN, ...(kind === 'correction' ? {
  operation: 'correction', payload: { concerns: [1], speaks_of: day, text: 'The forcing of the door was heard.', does: 'clarify' },
} : kind === 'session' ? { operation: 'session', payload: { players: ['lienhart'] } } : {
  operation: 'message', payload: { character: kind === 'refusal' ? 'greta' : 'hans', text: TEXT },
}) });
const isSteward = (kind: Case) => kind === 'correction' || kind === 'session';
const senderOf = (kind: Case) => isSteward(kind) ? STEWARD : SENDER;
const partyOf = (kind: Case) => isSteward(kind) ? 'steward' as const : 'table' as const;

function schedule(kind: Case, faults: readonly Fault[]): Schedule {
  return {
    start: Date.parse('2026-12-11T00:00:00Z'), until: 1000,
    seed: '1', latency: Array.from({ length: 20 }, () => 1), ties: ['store', 'time', 'input'],
    inputs: [
      { at: 100, kind: 'party', party: partyOf(kind), act: { do: 'submit', ...fixture(kind) } },
      ...[200, 300, 400, 500].map(at => ({ at, kind: 'party' as const, party: partyOf(kind), act: { do: 'connect' } })),
    ], faults,
  };
}

async function commits(store: Store): Promise<StoredCommit[]> {
  const head = await store.head();
  return head.commit === 0 ? [] : store.commits(1, head.commit);
}

/** Actual mechanisms. Known write failure requires a new opening, not a
 * silent retry on the failed writer (A72). The schedule's platform opens
 * again on the next incoming call; a failed administrative write is retried
 * before listening. A killed port never reports a failed write. */
async function actual(ports: Ports, kind: Case, journal: Journal): Promise<void> {
  const written = () => new Date(ports.clock.now()).toISOString();
  let life: Life<Item> | undefined;
  let desk: RequestDesk;
  async function open(): Promise<void> {
    for (;;) {
      const prior = await commits(ports.store);
      // The session a killed life left unanchored: the platform writes its anchor once the store is checked (A73).
      const missed = prior.filter(c => c.entries.some(e => (JSON.parse(e.text) as BookEntry).kind === 'world') &&
        !journal.some(j => 'anchor' in j && j.anchor === c.commit));
      const held = prior.flatMap(c => c.entries.map(e => JSON.parse(e.text) as BookEntry));
      const book: MessageBook = {
        playerOf: c => c === 'hans' ? SENDER.player : undefined,
        hasCharacter: p => characterOf(p) !== undefined,
        pendingStop: () => undefined, now: () => ({ fiction: FICTION, scene: null }),
        sessions: () => held.filter(e => e.kind === 'world' && (e.payload as {what?: string}).what === 'session').length, entry: seq => held.find(e => e.seq === seq),
        asAt: () => ({ reader: isSteward(kind) ? stewardReader : reader, options: {} }),
      };
      const corrections: CorrectionBook = {
        entry: book.entry, hasRecord: () => false, narrowings: () => extractNarrowings(held),
        scene: () => null, asAt: () => ({ steward: stewardReader,
          options: { narrowings: extractNarrowings(held), lookupEntry: book.entry } }),
      };
      desk = new RequestDesk({
        writer: { request: async (decide, occasion) => {
          const w = await life!.request(decide, occasion);
          held.push(...w.entries.map(e => JSON.parse(e.text) as BookEntry));
          return w;
        } },
        generation: () => 1, operations: new Map([...messageOperations({ schemas: SCHEMAS, book, written }),
          ['correction', correctionOperation({ schemas: SCHEMAS, book: corrections, written })]]),
      });
      try {
        life = await openEngine<Item>({
          store: ports.store, schemas: SCHEMAS, secrets: playSecrets(GENESIS),
          clock: ports.clock, wakeUps: ports.clock, bundle, registry: { characterOf },
          campaign: SENDER.campaign, written, admitGenesis: record => { admitGenesis(record); },
          owed: { changesViews: () => false }, correction: () => { throw Error('no correction owed'); },
          source: () => { throw Error('no occasion owed'); }, requests: desk,
          // A session opens only with an anchor to wait for (A73); this one is durable at once.
          anchor: async commit => { journal.push({ anchor: commit }); },
          reconcile: () => { for (const c of missed) journal.push({ anchor: c.commit }); },
          onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
          damaged: { generation: 1, report: n => 'matrix@' + n, send: n => { throw Error(JSON.stringify(n)); } },
        });
        ports.held(heldBy(() => life!));
        ports.opening('open');
        return;
      } catch (error) {
        if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
      }
    }
  }
  await open();
  ports.transport.serve({
    connected() {},
    async arrive(a): Promise<Answer> {
      if (life!.loop.stopped) await open();
      if (a.kind === 'catch-up') throw Error('outside M1 message fixture');
      const answer = await (a.kind === 'request' ? desk.request(a) : desk.status(a));
      if (answer.kind === 'reply') journal.push({ answered: a.token });
      return answer;
    },
  });
}

/** R's bytes, independent of the production writer, ledger and renderers.
 * This is a fixed-adjudication extension of the M1.23o message model:
 * it adds the canonical envelopes and actual admission/receipt positions. */
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
type Fields = Record<string, unknown>;
const refusal = { code: 'unregistered', path: '/character', stands_if: 'a player character registered with the sender named, as a new item' };
const reply = (kind: Case): Answer => ({
  kind: 'reply',
  body: canonical({ token: TOKEN, generation: 1, ...(kind === 'refusal'
    ? { answer: 'refused', refused: [refusal] } : { answer: 'wrote', batches: kind === 'session' ? [] : [kind === 'correction' ? 2 : 1] }) }),
});
function plan(commit: number, priorSeq: number, entries: StoredCommit['entries'], drafts: readonly Fields[]): StoredCommit {
  const records = drafts.map((draft, n) => ({ text: canonical({ ...draft, position: { commit, at: priorSeq + entries.length, n } }) }));
  return { commit, entries, records, row: { text: canonical({
    commit, entries: entries.map(e => [e.seq, hash(e.text)]), records: records.map(r => hash(r.text)),
  }) } };
}

async function reference(ports: Ports, kind: Case, journal: Journal): Promise<void> {
  const refused = kind === 'refusal';
  let failed = false;
  let settled = false;
  async function open(): Promise<void> {
    const prior = await commits(ports.store);
    const records = prior.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields));
    const life = records.filter(r => r.kind === 'opening').length + 1;
    const seq = prior.reduce((n, c) => n + c.entries.length, 0);
    settled = records.some(r => r.kind === 'receipt' && r.token === TOKEN);
    const session = kind === 'session' ? prior.find(c => c.entries.length > 0)?.commit : undefined;
    for (;;) {
      try {
        // Step 2's end, before the opening's own record: a missed anchor is written first.
        if (session !== undefined && !journal.some(j => 'anchor' in j)) journal.push({ anchor: session });
        await ports.store.commit(plan(prior.length + 1, seq, [], [{ kind: 'opening', generation: 1, life, release: RELEASE }]));
        failed = false;
        for (const moment of ['rebuilt', 'phase 2 ended', 'open']) ports.opening(moment);
        return;
      } catch (error) {
        if (!(error instanceof WriteFailed)) throw error;
      }
    }
  }
  const answered = (): Answer => { journal.push({ answered: TOKEN }); return reply(kind); };
  await open();
  ports.transport.serve({
    connected() {},
    async arrive(a): Promise<Answer> {
      if (failed) await open();
      if (a.kind === 'catch-up') throw Error('outside M1 message reference');
      deepStrictEqual(a.sender, senderOf(kind));
      equal(a.token, TOKEN);
      equal(a.generation, 1);
      if (a.kind === 'status') return settled ? answered() : { kind: 'token', state: 'unknown' };
      const { operation, payload } = fixture(kind);
      equal(a.operation, operation);
      equal(a.payload, canonical(payload));
      if (settled) return answered();
      const head = await ports.store.head();
      const first = kind === 'correction' ? 2 : 1;
      equal(head.seq, first - 1, 'only the stipulated source precedes this item');
      const envelope = kind === 'correction' ? {
        kind: 'correction', writer: 'steward', class: 'patent', audience: source.audience, fiction: day, payload,
      } : kind === 'session' ? {
        kind: 'world', writer: 'engine', class: 'patent', audience: { none: true }, fiction: FICTION,
        payload: { what: 'session', fields: { session: 1, players: ['lienhart'] } },
      } : {
        kind: 'said', writer: 'relay', class: { close: SENDER.player }, audience: { present: [{ who: 'hans' }] },
        fiction: FICTION, payload: { player: SENDER.player, character: 'hans', text: TEXT },
      };
      const entries = refused ? [] : [{ seq: first, text: canonical({
        seq: first, batch: first, prev: hash(kind === 'correction' ? sourceText : GENESIS), ...envelope,
        scene: null, written: new Date(ports.clock.now()).toISOString(), request: TOKEN,
      }) }];
      const admission = { kind: 'admission', token: TOKEN, sender: senderOf(kind), generation: 1,
        operation, digest: hash(canonical({ operation, payload })), request: payload };
      const receipt = { kind: 'receipt', token: TOKEN, generation: 1, as_of: head.seq + entries.length,
        ...(refused ? { answer: 'refused', reply: { refused: [refusal] } } : { answer: 'wrote', batches: [first] }) };
      try {
        await ports.store.commit(plan(head.commit + 1, head.seq, entries, [admission, receipt]));
        settled = true;
        if (kind === 'session') journal.push({ anchor: head.commit + 1 });
        return answered();
      } catch (error) {
        if (!(error instanceof WriteFailed)) throw error;
        failed = true;
        return { kind: 'status', status: 'engine-fault' };
      }
    },
  });
}

const sourceText = canonical({ ...source, seq: 1, batch: 1, prev: hash(GENESIS), written: seedWritten });
async function run(kind: Case, faults: readonly Fault[], brokenTable?: Party): Promise<Outcome> {
  const refused = kind === 'refusal';
  const expectedStore = new MemoryStore(GENESIS), actualStore = new MemoryStore(GENESIS);
  if (kind === 'correction') {
    const writer = await BookWriter.open({ store: actualStore, schemas: SCHEMAS, secrets: playSecrets(GENESIS) });
    await writer.write({ written: seedWritten, entries: [source] });
    await expectedStore.commit(plan(1, 0, [{ seq: 1, text: sourceText }], []));
    deepStrictEqual(await commits(actualStore), await commits(expectedStore), 'existing clarification source');
  }
  const config = {
    schedule: schedule(kind, faults), openings: OPENINGS, parties: { [partyOf(kind)]: outbox(partyOf(kind), senderOf(kind)) },
  };
  const expectedJournal: Journal = [], journal: Journal = [];
  const expected = await play({ ...config, store: () => expectedStore, engine: ports => reference(ports, kind, expectedJournal), openings: { ...OPENINGS, reference: true } });
  const got = await play({ ...config, ...(brokenTable === undefined ? {} : { parties: { table: brokenTable } }),
    store: () => actualStore, engine: ports => actual(ports, kind, journal) });
  // R: bytes, delivery order, actual losses, positions, and devices, including
  // written/prev and every administrative commit. Both executions use the hook.
  reached(expected.events, expected.recorded, faults);
  reached(got.events, got.recorded, faults);
  // G: the logical item is still the same exactly-once admission/receipt;
  // no transport status was mistaken for a final answer by the table.
  ok(got.alive);
  const records = got.store.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields));
  equal(records.filter(r => r.kind === 'admission' && r.token === TOKEN).length, 1, 'G4: original item admitted once');
  equal(records.filter(r => r.kind === 'receipt' && r.token === TOKEN).length, 1, 'G4: original item answered once');
  equal(got.store.flatMap(c => c.entries).length, refused ? 0 : kind === 'correction' ? 2 : 1, 'G4: no duplicated book entry');
  const answer = reply(kind);
  ok(answer.kind === 'reply');
  deepStrictEqual(got.devices[partyOf(kind)], [{ ...fixture(kind), state: refused ? 'refused' : 'taken', reply: answer.body }], 'G4: durable item drained under its own token');
  deepStrictEqual(got, expected); // R: full independent comparison, unchanged.
  // R: each anchor and answer, in order. A73: one anchor, the session's, before anything answers for it.
  deepStrictEqual(journal, expectedJournal, 'R: anchors and answers');
  const anchors = journal.flatMap(j => 'anchor' in j ? [j.anchor] : []);
  deepStrictEqual(anchors, kind === 'session' ? [got.store.find(c => c.entries.length > 0)!.commit] : [], 'A73: one anchor, for the session alone');
  if (kind === 'session') ok('anchor' in journal[0]!, 'A73: the session is answered only once it is anchored');
  return got;
}

// Each sweep is registered under a literal title, so the coverage manifest can
// name it (M1.30c).
function sweep(kind: Case, label: string) {
  return async (t: TestContext) => {
    const clean = await run(kind, []);
    let singles = 0, doubles = 0;
    const report = coverageTable(label.split(' ')[0]!, label, line => t.diagnostic(line));
    for (const first of boundaries(clean.events).flatMap(e => faultsAt(e.boundary, false))) {
      const once = await run(kind, [first]);
      singles++;
      report.count(once.recorded);
      for (const second of continuation(once.events, first, false)) {
        const twice = await run(kind, [first, second]);
        doubles++;
        report.count(twice.recorded);
      }
    }
    ok(singles > 0 && doubles > 0);
    report.finish();
    t.diagnostic(label + ': ' + singles + ' single, ' + doubles + ' second faults');
  };
}

test('M1.25o: B1 message clean, single and second recovery faults', sweep('message', 'B1 message'));
test('M1.25o: B20 refusal clean, single and second recovery faults', sweep('refusal', 'B20 refusal'));
test('M1.25o: B13 clarification clean, single and second recovery faults', sweep('correction', 'B13 clarification'));
test('M1.25o: B12 session (book port) clean, single and second recovery faults', sweep('session', 'B12 session (book port)'));


/** M1.19b's verified-copy recovery fixture: a session already durable,
 * its copy owed. The engine's real opening and copy-record writer use the
 * platform test port; the port itself is not a filesystem durability test.
 * The copied image is the original receipt prefix, never a later opening. */
test('M1.25o: B21 checked copy, including all three copy-port cuts', async t => {
  const cleanSession = await run('session', []);
  const seed = cleanSession.store;
  const sessionCommit = seed.find(c => c.records.some(r => {
    const o = JSON.parse(r.text) as Fields;
    return o.kind === 'receipt' && o.token === TOKEN;
  }))!;
  ok(sessionCommit);
  const receipt = JSON.parse(sessionCommit.records[1]!.text) as { position: {commit: number; at: number; n: number} };
  const wanted = { entry: 1, commit: sessionCommit.commit, holds: receipt.position };
  const copyId = 'c0'.repeat(32); // the existing M1.19b platform's verified identity
  const copyCommit = (commit: number) => plan(commit, 1, [], [{ kind: 'copy', generation: 1, copy: copyId, session: 1, holds: wanted.holds }]);
  const openings = { ...OPENINGS, owed: (before: readonly StoredCommit[]) =>
    before.some(c => c.records.some(r => (JSON.parse(r.text) as Fields).kind === 'copy')) ? [] : [copyCommit(before.length + 2)] };
  async function execute(faults: readonly Fault[], model: boolean) {
    const store = new MemoryStore(GENESIS);
    for (const c of seed) await store.commit(c);
    let harness!: Harness;
    let image: string | undefined;
    let lifeNumber = 0;
    const engine = async (ports: Ports) => {
      const mine = ++lifeNumber;
      const mark = (moment: string) => {
        ok(harness.alive && mine === lifeNumber, 'only a live copy can publish a boundary');
        if (harness.boundary({ class: 'copy', moment }) !== 'go') throw Error('copy life killed');
      };
      const take = async (copy: typeof wanted) => {
        deepStrictEqual(copy, wanted);
        mark('begun');
        const prefix = await ports.store.commits(1, copy.commit);
        deepStrictEqual(prefix, seed.slice(0, copy.commit));
        image = canonical(prefix);
        mark('written');
        equal(image, canonical(seed.slice(0, copy.commit)));
        mark('verified');
        return { verified: copyId };
      };
      if (model) {
        for (;;) {
          const prefix = await commits(ports.store);
          const rows = prefix.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields));
          const life = rows.filter(r => r.kind === 'opening').length + 1;
          try {
            await ports.store.commit(plan(prefix.length + 1, 1, [], [{ kind: 'opening', generation: 1, life, release: RELEASE }]));
            // An owed copy is administrative: it begins as the loop is given its items, and phase 2 ends once it is recorded.
            const taking = rows.some(r => r.kind === 'copy') ? undefined : take(wanted);
            taking?.catch(() => undefined); // killed as it began: the mark below says so
            ports.opening('rebuilt');
            if (taking !== undefined) {
              await taking;
              await ports.store.commit(copyCommit(prefix.length + 2));
            }
            ports.opening('phase 2 ended');
            ports.opening('open');
            return;
          } catch (error) {
            if (!(error instanceof WriteFailed)) throw error;
          }
        }
      }
      for (;;) {
        try {
          const life = await openEngine<Item>({
            store: ports.store, schemas: SCHEMAS, secrets: playSecrets(GENESIS), clock: ports.clock, wakeUps: ports.clock,
            bundle, registry: { characterOf }, campaign: SENDER.campaign,
            written: () => new Date(ports.clock.now()).toISOString(),
            owed: { changesViews: () => false }, correction: () => { throw Error('no correction owed'); },
            source: () => { throw Error('no occasion owed'); }, anchor: async commit => { equal(commit, sessionCommit.commit); },
            copy: take,
            onPhase: phase => ports.opening(phase === 2 ? 'rebuilt' : 'phase 2 ended'),
            damaged: { generation: 1, report: n => 'matrix@' + n, send: n => { throw Error(JSON.stringify(n)); } },
          });
          await life.loop.whenIdle();
          if (!life.loop.stopped) { ports.held(heldBy(() => life)); ports.opening('open'); return; }
          throw life.loop.stopReason;
        } catch (error) {
          if (!(error instanceof EngineFault && error.cause instanceof WriteFailed)) throw error;
        }
      }
    };
    harness = new Harness({ store, engine, openings: { ...openings, ...(model ? { reference: true } : {}) }, schedule: {
      start: Date.parse('2026-12-11T00:00:00Z'), until: 1000,
      seed: '1', latency: Array.from({ length: 20 }, () => 1), ties: ['store', 'time', 'input'], inputs: [], faults,
    } });
    await harness.run();
    reached(harness.events, harness.recorded, faults);
    return { events: harness.events, recorded: harness.recorded, store: await commits(store), image, alive: harness.alive };
  }
  async function judged(faults: readonly Fault[]) {
    const expected = await execute(faults, true);
    const got = await execute(faults, false);
    deepStrictEqual(got, expected, canonical(faults));
    ok(got.alive);
    deepStrictEqual(got.store.slice(0, seed.length), seed);
    const copies = got.store.flatMap(c => c.records.map(r => JSON.parse(r.text) as Fields)).filter(r => r.kind === 'copy');
    equal(copies.length, 1);
    equal(copies[0]!.copy, copyId);
    equal(got.image, canonical(seed.slice(0, wanted.commit)));
    return got;
  }
  const clean = await judged([]);
  deepStrictEqual(boundaries(clean.events).filter(e => e.boundary.class === 'copy').map(e => e.boundary.moment), ['begun', 'written', 'verified']);
  const report = coverageTable("B21", "owed verified copy", line => t.diagnostic(line));
  let singles = 0, doubles = 0;
  for (const first of boundaries(clean.events).flatMap(e => faultsAt(e.boundary, false))) {
    const once = await judged([first]); singles++; report.count(once.recorded);
    for (const second of continuation(once.events, first, false)) {
      const twice = await judged([first, second]); doubles++; report.count(twice.recorded);
    }
  }
  ok(singles > 0 && doubles > 0);
  report.finish();
  t.diagnostic('B21 | owed verified copy | ' + singles + ' single, ' + doubles + ' second faults');
});


// M1.26o, Part 8 §13 X10/X11: use the actual B1 matrix schedule, not an
// invented trace. Only the restarted table is broken; R and the good
// table are untouched. A clean run and the same kill with the good table
// must pass. Require the named G4 assertion, not an arbitrary exception.
function brokenTable(fault: 'drop' | 'fresh-token'): Party {
  const good = outbox('table', SENDER);
  return { ...good, start(desk) {
    return good.start({ ...desk, saved() {
      const saved = desk.saved();
      if (saved === null) return saved;
      const items = saved as unknown as OutboxItem[];
      return (fault === 'drop'
        ? items.filter(item => item.state !== 'pending')
        : items.map(item => item.state === 'pending' ? { ...item, token: 'matrix-message-9999' } : item)) as unknown as typeof saved;
    } });
  } };
}

function brokenRestart(mode: 'drop' | 'fresh-token', moment: 'outbox durable' | 'answer received', reason: string) {
  return async () => {
    const clean = await run('message', []);
    await run('message', [], brokenTable(mode)); // no restart: mutation inert
    const cut = boundaries(clean.events).find(e => e.boundary.class === 'party' &&
      e.boundary.party === 'table' && e.boundary.moment === moment);
    ok(cut, 'real table boundary in clean trace');
    const fault: Fault = { boundary: cut.boundary, verdict: 'party killed' };
    await run('message', [fault]); // identical cut with the good table
    await rejects(run('message', [fault], brokenTable(mode)),
      { code: 'ERR_ASSERTION', message: new RegExp(reason) });
  };
}

test('M1.26o X10: G4 rejects the broken restarted table', brokenRestart('drop', 'outbox durable', 'G4: original item admitted once'));
test('M1.26o X11: G4 rejects the broken restarted table', brokenRestart('fresh-token', 'answer received', 'G4: no duplicated book entry'));
