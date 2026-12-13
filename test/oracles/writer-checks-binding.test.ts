// M1.9oa: independent writer-boundary binding.
// Part 1 sections 4, 14 and 20. The expected outcomes are the M1.9o fixtures
// and the designer's strict-before date ruling, not the engine's check helper.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BatchRefused, type EntryDraft } from '../../src/core/book.ts';
import type { BookEntry } from '../../src/core/audience.ts';
import { ChecksRefused } from '../../src/core/checks.ts';
import { requestDigest, type Payload } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import { warrantRefusal } from '../../src/core/warrant.ts';
import { deathStorageCases, preparedDeath, worldDeath } from './death-identity.ts';
import type { Json } from '../../src/core/canonical.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';

interface Fixture {
  readonly name: string;
  readonly entry: EntryDraft;
  readonly fault: { readonly path: readonly (string | number)[]; readonly replacement: unknown };
}
const { cases } = JSON.parse(readFileSync(new URL('../vectors/book/writer-checks.json', import.meta.url), 'utf8')) as { cases: Fixture[] };
const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'writer-check binding' });
const written = '2026-12-04T08:00:00.125Z';
const fiction = { day: '1495-09-16' };
const marker: EntryDraft = { kind: 'shown', writer: 'narrator', class: 'patent', audience: { present: [{ who: 'lienhart' }] }, fiction, payload: { text: 'A cup stands on the table.' } };

function draft(e: EntryDraft): EntryDraft {
  const { kind, writer, class: cls, audience, fiction, payload } = e;
  return { kind, writer, class: cls, audience, fiction, payload };
}
function faulted(c: Fixture, replacement: unknown = c.fault.replacement): EntryDraft {
  const copy = structuredClone(draft(c.entry));
  let parent = copy as unknown as Record<string | number, unknown>;
  for (const part of c.fault.path.slice(0, -1)) {
    ok(Object.hasOwn(parent, part));
    parent = parent[part] as Record<string | number, unknown>;
  }
  const key = c.fault.path.at(-1)!;
  ok(Object.hasOwn(parent, key));
  parent[key] = replacement;
  return copy;
}
async function setup() {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets() });
  await writer.write({ entries: [marker], written });
  return { store, writer };
}
async function assertWritten(e: EntryDraft) {
  const { store, writer } = await setup();
  const before = await store.head();
  const result = await writer.write({ entries: [marker, e], written });
  strictEqual(result.commit, before.commit + 1);
  strictEqual(result.entries.length, 2);
  const last = JSON.parse(result.entries[1]!.text);
  deepStrictEqual(last.payload, e.payload);
  deepStrictEqual(last.class, e.class);
  deepStrictEqual(last.audience, e.audience);
  deepStrictEqual((await store.commits(result.commit, result.commit))[0]!.entries, result.entries);
}
async function assertRefused(e: EntryDraft) {
  const { store, writer } = await setup();
  const before = await store.head();
  const prefix = await store.commits(1, before.commit);
  const writerHead = structuredClone(writer.head);
  const accepted = await writer.write({ entries: [marker, e], written }).then(() => true, () => false);
  const after = await store.head();
  deepStrictEqual({ accepted, head: after, commits: await store.commits(1, after.commit), writerHead: writer.head },
    { accepted: false, head: before, commits: prefix, writerHead }, 'refusal leaves all durable bytes and the writer head unchanged');
  strictEqual(writer.state, 'open');
  const next = await writer.write({ entries: [marker], written });
  strictEqual(next.commit, before.commit + 1, 'a lawful next write still works');
  strictEqual(next.entries[0]!.seq, writerHead.chain.seq + 1);
}

// The four dispatched/record checks need no authenticated relay or registry port.
// The other five paired fixtures below use real registry/request prefixes. A semantic refusal must happen even when an
// otherwise valid entry precedes the fault in the same batch.
for (const c of cases.filter(c => c.entry.kind === 'world' || c.entry.kind === 'prepared')) {
  test('M1.9oa normal writer: ' + c.name, async () => {
    await assertWritten(draft(c.entry));
    await assertRefused(faulted(c));
  });
}
test('M1.9oa ruling #32: same-day history is refused atomically', async () => {
  const c = cases.find(c => c.name === 'future history lines are refused')!;
  await assertWritten(draft(c.entry));
  await assertRefused(faulted(c, '1495-09-16'));
});

/** M1.9oa continued: the other five M1.9o pairs, actual writer, independent registry fixture. */
const players = new Map([['alex', 'lienhart'], ['bea', 'veit']]);
const registry = { characterOf: (p: string) => players.get(p) };
const pair = { present: [{ who: 'lienhart' }, { who: 'veit' }] };
const one = { present: [{ who: 'lienhart' }] };
const other = { present: [{ who: 'veit' }] };
const none = { none: true } as const;
const day = { day: '1495-09-16' };
const personFixture = cases.find(c => c.name === 'person record validates against the dispatched registration schema')!;
const person = (handle: string, player: string): EntryDraft => {
  const p = draft(personFixture.entry);
  const record = p.payload.record as Record<string, Json>;
  const sheet = record.sheet as Record<string, Json>;
  return { ...p, payload: { what: 'person', record: { ...record, handle, names: [handle], household: handle + '-house',
    player, sheet: { ...sheet, person: handle } } } };
};
async function registered() {
  const store = new MemoryStore(genesis);
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry });
  await writer.write({ records: [{ kind: 'opening', generation: 1, life: 1, release: 'ab'.repeat(32) }], written });
  await writer.write({ entries: [person('lienhart', 'alex'), person('veit', 'bea')], written });
  await writer.write({ entries: [marker], written });
  return { store, writer };
}
type FixtureStore = Awaited<ReturnType<typeof registered>>;
const chars = (p: string) => players.get(p);
function relay(e: EntryDraft, player = 'alex', token = 'oracle-relay-000001'): WriteOrder {
  const operation = e.kind === 'said' ? 'message' : 'aside';
  const request: Payload = operation === 'message' ? { character: chars(player)!, text: e.payload.text } : { text: e.payload.text };
  return { entries: [e], request: token, written, records: [
    { kind: 'admission', token, generation: 1, sender: { party: 'relay', campaign: 'p05', player }, operation,
      digest: requestDigest(operation, request), request },
  ], receipt: { token, generation: 1, answer: 'wrote', earlier: [] } };
}
async function snapshot(s: FixtureStore) {
  const head = await s.store.head();
  return { head, commits: await s.store.commits(1, head.commit), writer: structuredClone(s.writer.head) };
}
async function refuseOrder(s: FixtureStore, order: WriteOrder) {
  const before = await snapshot(s);
  const error = await s.writer.write(order).then(() => undefined, (e: unknown) => e);
  // Check state before asserting rejection, so an incorrectly accepted batch reports the durable leak.
  deepStrictEqual(await snapshot(s), before, 'the entire batch and its ledger records are absent');
  ok(error instanceof ChecksRefused || error instanceof BatchRefused, 'must refuse at the writer boundary');
  strictEqual(s.writer.state, 'open');
}
async function writeOrder(s: FixtureStore, order: WriteOrder) {
  const before = await s.store.head();
  const result = await s.writer.write(order);
  strictEqual(result.commit, before.commit + 1);
  strictEqual(result.entries.length, order.entries?.length ?? 0);
  strictEqual(result.head.seq, before.seq + result.entries.length);
  const durable = (await s.store.commits(result.commit, result.commit))[0]!;
  deepStrictEqual(durable.entries, result.entries);
  deepStrictEqual(durable.records, result.records);
  for (const [i, e] of (order.entries ?? []).entries()) {
    const stored = JSON.parse(result.entries[i]!.text);
    deepStrictEqual(stored.payload, e.payload);
    deepStrictEqual(stored.class, e.class);
    deepStrictEqual(stored.audience, e.audience);
  }
  return result;
}
async function assertFold(s: FixtureStore) {
  const fold = new LedgerFold(schemas);
  const head = await s.store.head();
  for (const c of await s.store.commits(1, head.commit)) deepStrictEqual(fold.take(c), [], 'lawful fixture commit ' + c.commit);
}
for (const c of cases.filter(c => ['said', 'whispered', 'aside'].includes(c.entry.kind))) {
  test('M1.9oa normal writer with registry: ' + c.name, async () => {
    const s = await registered();
    const order = (e: EntryDraft): WriteOrder => e.writer === 'relay' ? relay(e) : { entries: [marker, e], written };
    // Relay requests have one entry by the B1/B2 contract; the admission and receipt are atomic with it.
    // For narrator batches the lawful marker precedes the one-field fault in the same batch.
    await refuseOrder(s, order(faulted(c)));
    await writeOrder(s, order(draft(c.entry)));
    await assertFold(s);
  });
}
const correction = (concerns: number[], audience: EntryDraft['audience'], cls: EntryDraft['class'] = 'patent'): EntryDraft => ({
  kind: 'correction', writer: 'steward', class: cls, audience, fiction: day,
  payload: { does: 'clarify', concerns, speaks_of: day, text: 'The cup was silver.' },
});
const narrowing = (target: number, to: string[], audience: EntryDraft['audience']): EntryDraft => ({
  ...correction([target], audience), payload: { does: 'narrow', concerns: [target], speaks_of: day, text: 'Only these were present.', narrows: { entry: target, to } },
});
test('M1.9oa correction: written class, shared unmarked audience, and existence are checked atomically', async () => {
  const s = await registered();
  const w = await writeOrder(s, { entries: [{ ...marker, audience: { present: [{ who: 'lienhart', marks: ['within-call'] }] } }], written });
  const target = w.entries[0]!.seq;
  await refuseOrder(s, { entries: [marker, correction([target], one, 'sealed')], written });
  await refuseOrder(s, { entries: [marker, correction([target], { present: [{ who: 'lienhart', marks: ['within-call'] }] })], written });
  await refuseOrder(s, { entries: [marker, correction([target], other)], written });
  await refuseOrder(s, { entries: [marker, correction([target + 100], one)], written });
  await writeOrder(s, { entries: [marker, correction([target], one)], written });
});
test('M1.9oa correction: a prior or in-batch narrowing binds only going forward', async () => {
  let s = await registered();
  const target = (await writeOrder(s, { entries: [{ ...marker, audience: pair }], written })).entries[0]!.seq;
  await refuseOrder(s, { entries: [marker, narrowing(target, ['lienhart'], one)], written });
  await writeOrder(s, { entries: [correction([target], pair), narrowing(target, ['lienhart'], pair)], written });
  s = { store: s.store, writer: await BookWriter.open({ store: s.store, schemas, secrets: conformanceSecrets(), registry }) };
  await refuseOrder(s, { entries: [marker, correction([target], pair)], written });
  await writeOrder(s, { entries: [correction([target], one)], written });
  const second = (await writeOrder(s, { entries: [{ ...marker, audience: pair }], written })).entries[0]!.seq;
  await refuseOrder(s, { entries: [narrowing(second, ['veit'], pair), correction([second], pair)], written });
  await writeOrder(s, { entries: [narrowing(second, ['veit'], pair), correction([second], other)], written });
});
test('M1.9oa correction: close class belongs to the cited entry, not another player', async () => {
  const s = await registered();
  const c = cases.find(c => c.name === 'whispered class owns the whisper')!;
  const target = (await writeOrder(s, { entries: [draft(c.entry)], written })).entries[0]!.seq;
  await refuseOrder(s, { entries: [marker, correction([target], one, 'patent')], written });
  await refuseOrder(s, { entries: [marker, correction([target], one, { close: 'bea' })], written });
  await writeOrder(s, { entries: [marker, correction([target], one, { close: 'alex' })], written });
});

// Part 1 §§14,22 and Part 3 §17. Storage id is forbidden independently of whether
// the shared view schema accepts it. The positive case differs by exactly that member.
// The fixture uses an authored, typed dated-entry source; executing the scheduler and
// interpreting the cause of death are M3, not part of this writer-boundary control.
const datedSource: EntryDraft = { kind: 'prepared', writer: 'preparer', class: 'sealed', audience: none, fiction: day,
  payload: { what: 'dated-entry', record: { kind: 'act', when: day, who: 'peter', prose: 'The old man falls ill.',
    options: [{ act: 'He lies ill.', weights: { default: 1 }, effect: { nothing: true } }] } } };
for (const kind of ['prepared', 'world'] as const) {
  for (const c of deathStorageCases(kind === 'prepared' ? preparedDeath : worldDeath, 8)) {
    test('M1.9oa death ' + kind + ' storage id: ' + c.name, async () => {
      const s = await registered();
      const npc = (handle: string): EntryDraft => ({ kind: 'prepared', writer: 'preparer', class: 'sealed', audience: none, fiction: day,
        payload: { what: 'person', record: { handle, names: [handle], sex: 'man', estate: 'burgher', home: 'steltz', household: handle + '-house' } } });
      await writeOrder(s, { entries: [npc('hans'), npc('peter')], written });
      const source = (await writeOrder(s, { entries: [datedSource], written })).entries[0]!.seq;
      const seq = s.writer.head.chain.seq + 2;
      strictEqual(seq, 8, 'independent first-entry id in this fixture');
      const fields = { ...c.fields, when: kind === 'prepared' ? { day: '1495-09-15' } : day, writer: kind === 'prepared' ? seq : source } as EntryDraft['payload'];
      const entry: EntryDraft = kind === 'prepared'
        ? { kind, writer: 'preparer', class: 'sealed', audience: none, fiction: day, payload: { what: 'death', record: fields } }
        : { kind, writer: 'engine', class: 'patent', audience: one, fiction: day, payload: { what: 'death', fields } };
      const order = { entries: [marker, entry], written };
      if (c.storedAllowed) {
        await writeOrder(s, order);
      } else {
        await refuseOrder(s, order);
        const lawful = { ...fields };
        delete lawful.id;
        await writeOrder(s, { entries: [marker, { ...entry, payload: { what: 'death', [kind === 'prepared' ? 'record' : 'fields']: lawful } }], written });
      }
    });
  }
}

// Warrant routes are not built in M1. Bind the existing predicate to *actual committed*
// writer output; this is not a claim that an enter/episode writer has been implemented.
test('M1.9oa warrant input from durable book: existence, order, kind and actor', async () => {
  const s = await registered();
  const said = draft(cases.find(c => c.name === 'said class owns the declaration')!.entry);
  const a = (await writeOrder(s, relay(said))).entries[0]!.seq;
  const bea: EntryDraft = { ...said, class: { close: 'bea' }, audience: other, payload: { ...said.payload, player: 'bea', character: 'veit' } };
  const b = (await writeOrder(s, relay(bea, 'bea', 'oracle-relay-000002'))).entries[0]!.seq;
  const shown = (await writeOrder(s, { entries: [marker], written })).entries[0]!.seq;
  const stored = (await snapshot(s)).commits.flatMap(c => c.entries).map(e => JSON.parse(e.text) as BookEntry);
  const lookup = { entry: (seq: number) => stored.find(e => e.seq === seq), characterOf: chars,
    playerOf: (character: string) => [...players].find(([, who]) => who === character)?.[0] };
  const act = { on: 'lienhart' };
  strictEqual(warrantRefusal(act, shown + 1, [a], lookup), undefined);
  for (const n of [b, shown, shown + 100]) strictEqual(warrantRefusal(act, shown + 1, [n], lookup)?.why, 'no-warrant');
  strictEqual(warrantRefusal(act, a, [a], lookup)?.why, 'no-warrant');
  strictEqual(warrantRefusal(act, a - 1, [a], lookup)?.why, 'no-warrant');
  await assertFold(s);
});

// Part 1 §8. Use an actual staged next head/end and its typed block as the scene
// anchor; no draw or scene execution is attributed to M1's writer.
async function withScene(gifts: readonly EntryDraft[] = []) {
  const s = await registered();
  const token = 'oracle-next-00000001';
  const fields = { to: { place: 'steltz' }, company: [{ name: 'lienhart' }, { name: 'veit' }], unentered: 'none' };
  const head: EntryDraft = { kind: 'call', writer: 'narrator', class: 'sealed', audience: none, fiction: day,
    key: ['z1', 'next', 0], payload: { verb: 'next', fields } };
  const first = (await writeOrder(s, { entries: [head], request: token, written, records: [
    { kind: 'admission', token, sender: { party: 'narrator', campaign: 'p05' }, generation: 1, operation: 'next',
      digest: requestDigest('next', fields), request: fields },
  ] })).entries[0]!.seq;
  const span = draft(cases.find(c => c.name === 'span fields validate against the dispatched scheduler schema')!.entry);
  const block: EntryDraft = { kind: 'return', writer: 'engine', class: 'sealed', audience: none, fiction: day,
    payload: { verb: 'next', part: 'block', fields: { day: { feast: 'Sunday', kind: 'working day', hour: 'after Prime', weather: 'clear' }, place: 'steltz' } } };
  const result = await writeOrder(s, { entries: [span, ...gifts, block], request: token, written,
    receipt: { token, generation: 1, answer: 'wrote', earlier: [first] } });
  await assertFold(s);
  return { s, scene: result.entries.at(-1)!.seq, giftEntries: result.entries.slice(1, -1).map(e => e.seq) };
}
test('M1.9oa commitment order: earlier message in this scene since the last post, not a future or stale one', async () => {
  const { s, scene } = await withScene();
  let ordinal = 0;
  const choose = (answers?: number): WriteOrder => {
    const token = 'oracle-choose-' + String(++ordinal).padStart(8, '0');
    const fields: Payload = { person: 'veit', options: [{ act: 'He offers a day.', weight: 1 }, { act: 'He insists.', weight: 1 }], ...(answers === undefined ? {} : { answers }) };
    const call: EntryDraft = { kind: 'call', writer: 'narrator', class: 'sealed', audience: none, fiction: day, scene,
      key: ['z1', 'choose', scene, ordinal], payload: { verb: 'choose', fields } };
    const result: EntryDraft = { kind: 'return', writer: 'engine', class: 'sealed', audience: none, fiction: day, scene,
      ...(answers === undefined ? {} : { answers }), payload: { verb: 'choose', part: 'drawn', fields: { person: 'veit', act: 'He offers a day.', by: 'your weights' } } };
    return { entries: [call, result], request: token, written, records: [
      { kind: 'admission', token, generation: 1, sender: { party: 'narrator', campaign: 'p05' }, operation: 'call',
        digest: requestDigest('call', fields), request: fields },
    ], receipt: { token, generation: 1, answer: 'wrote', earlier: [] } };
  };
  await writeOrder(s, choose());
  const said = { ...draft(cases.find(c => c.name === 'said class owns the declaration')!.entry), scene };
  const message = (await writeOrder(s, relay(said))).entries[0]!.seq;
  await refuseOrder(s, choose());             // not ahead after the message
  await refuseOrder(s, choose(message + 100)); // not received
  await refuseOrder(s, choose(scene));         // not a message
  await writeOrder(s, choose(message));
  await writeOrder(s, { entries: [{ ...marker, scene }], written });
  await refuseOrder(s, choose(message));       // now stale
  await writeOrder(s, choose());
  await assertFold(s);
});


// Part 1 §5 and Part 2 §3: a gift whisper cites a filled slot of its own player.
// The scripted next supplies the return values (the draws themselves wait for M3).
const giftPart = (player: 'alex' | 'bea', gift: string): EntryDraft => ({
  kind: 'return', writer: 'engine', class: { close: player }, audience: player === 'alex' ? one : other,
  fiction: day, payload: { verb: 'next', part: 'gift', fields: { who: chars(player)!, occasion: 'a sacred time', gift } },
});
const voiced = (player: 'alex' | 'bea', voice: 'gift' | 'imagination', voices: number, scene: number): EntryDraft => ({
  kind: 'whispered', writer: 'narrator', class: { close: player }, audience: player === 'alex' ? one : other,
  fiction: day, scene, payload: { player, voice, voices, text: 'A sudden compunction.' },
});
test('M1.9oa gift whispers: filled own slot, not another player, another kind, an empty slot or a future entry', async () => {
  const { s, scene, giftEntries: [own, others] } = await withScene([giftPart('alex', 'compunction'), giftPart('bea', 'compunction')]);
  const prefix = { ...marker, scene };
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'gift', others!, scene)], written });
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'gift', scene, scene)], written });
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'gift', scene + 100, scene)], written });
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'imagination', own!, scene)], written });
  await writeOrder(s, { entries: [prefix, voiced('alex', 'gift', own!, scene)], written });
  await assertFold(s);
  for (const empty of ['nothing', '']) {
    const { s: fresh, scene: current, giftEntries: [unfilled, filled] } =
      await withScene([giftPart('alex', empty), giftPart('bea', 'compunction')]);
    await refuseOrder(fresh, { entries: [{ ...marker, scene: current }, voiced('alex', 'gift', unfilled!, current)], written });
    await writeOrder(fresh, { entries: [{ ...marker, scene: current }, voiced('bea', 'gift', filled!, current)], written });
    await assertFold(fresh);
  }
});

// Part 1 §4 and the world dispatch tables: a valid fields object is insufficient
// when the row is unknown, its class or fixed audience is wrong, or a close row
// is addressed to a different character. Each mutation keeps the other fields.
test('M1.9oa dispatched world entry: unknown row, fixed class and audience, and close audience refuse atomically', async () => {
  const s = await registered();
  const span = draft(cases.find(c => c.name === 'span fields validate against the dispatched scheduler schema')!.entry);
  await refuseOrder(s, { entries: [marker, { ...span, payload: { ...span.payload, what: 'unlisted' } }], written });
  await refuseOrder(s, { entries: [marker, { ...span, class: 'patent' }], written });
  await refuseOrder(s, { entries: [marker, { ...span, audience: one }], written });
  await writeOrder(s, { entries: [marker, span], written });
  const cue: EntryDraft = { kind: 'world', writer: 'engine', class: { close: 'alex' }, audience: one, fiction: day,
    payload: { what: 'cue', fields: { player: 'alex', of: 'a cue', says: 'The hinge is loose.' } } };
  await refuseOrder(s, { entries: [marker, { ...cue, audience: other }], written });
  await refuseOrder(s, { entries: [marker, { ...cue, class: 'sealed', audience: none }], written });
  await writeOrder(s, { entries: [marker, cue], written });
  await assertFold(s);
});


// Part 1 §5, Part 5 §11. The earlier scene, passage and message are real book
// entries; the M1 harness supplies the typed outputs of the not-yet-built
// moment-kept and memory-draw operations. This tests the writer's citation and
// visibility boundary, not memory selection, draw weights or derived records.
test('M1.9oa imagination whisper: earlier own memory entry, not another player or its draw row', async () => {
  const { s, scene } = await withScene();
  const passage = (await writeOrder(s, { entries: [{ ...marker, scene, audience: pair }], written })).entries[0]!.seq;
  async function keep(player: 'alex' | 'bea', token: string) {
    const who = chars(player)!;
    const said = { ...draft(cases.find(c => c.name === 'said class owns the declaration')!.entry), scene,
      class: { close: player }, audience: player === 'alex' ? one : other,
      payload: { player, character: who, text: 'I keep this moment: the cup recalls my father.' } } satisfies EntryDraft;
    const msg = (await writeOrder(s, relay(said, player, token + '-msg'))).entries[0]!.seq;
    const fields: Payload = { shape: 'a change in a person', cites: [msg, passage],
      fields: { person: who, change: 'a moment kept', words: 'The cup recalls my father.', keys: ['cup'], passion: 'grief' } };
    const call: EntryDraft = { kind: 'call', writer: 'narrator', class: 'sealed', audience: none, scene, fiction: day,
      key: ['z1', 'enter', msg, fields], cites: [msg, passage], payload: { verb: 'enter', fields } };
    const memory = s.writer.head.chain.seq + 2;
    const ret: EntryDraft = { kind: 'return', writer: 'engine', class: 'sealed', audience: none, scene, fiction: day,
      payload: { verb: 'enter', part: 'written', fields: { named: 'a moment kept', wrote: [memory] } } };
    await writeOrder(s, { entries: [call, ret], written, request: token, records: [
      { kind: 'admission', token, generation: 1, sender: { party: 'narrator', campaign: 'p05' }, operation: 'call',
        digest: requestDigest('call', fields), request: fields },
    ], receipt: { token, generation: 1, answer: 'wrote', earlier: [] } });
    return memory;
  }
  const a = await keep('alex', 'oracle-memory-keep-a');
  const b = await keep('bea', 'oracle-memory-keep-b');
  const stirring: EntryDraft = { ...marker, scene, audience: pair, payload: { text: 'His cup shines.' } };
  const stirred = s.writer.head.chain.seq + 1;
  const row = (who: string, memory: number): EntryDraft => ({
    kind: 'world', writer: 'engine', class: 'sealed', audience: none, fiction: day, scene,
    payload: { what: 'row', fields: { row: 'a memory surfaces', rule: 'Spiritus and Resistance Zero §3',
      who, about: memory, drawn: 'surfaces', wrote: [] } },
  });
  const memory = (player: 'alex' | 'bea', id: number, draw: number): EntryDraft => ({
    kind: 'world', writer: 'engine', class: { close: player }, audience: player === 'alex' ? one : other, fiction: day, scene,
    payload: { what: 'memory', fields: { who: chars(player)!, memory: id, passage, passion: 'grief',
      scene, draw, by: 'words', word_key: 'cup', stirred_by: stirred } },
  });
  const entries = [stirring, row('lienhart', a), memory('alex', a, stirred + 1), row('veit', b), memory('bea', b, stirred + 3)];
  const result = await writeOrder(s, { entries, written });
  const [own, otherMemory] = [result.entries[2]!.seq, result.entries[4]!.seq];
  const prefix = { ...marker, scene };
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'imagination', otherMemory, scene)], written });
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'imagination', stirred + 1, scene)], written });
  await refuseOrder(s, { entries: [prefix, voiced('alex', 'gift', own, scene)], written });
  await writeOrder(s, { entries: [prefix, voiced('alex', 'imagination', own, scene)], written });
  await assertFold(s);
});
