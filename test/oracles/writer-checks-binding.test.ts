// M1.9oa: independent writer-boundary binding, first checkpoint.
// Part 1 sections 4, 14 and 20. The expected outcomes are the M1.9o fixtures
// and the designer's strict-before date ruling, not the engine's check helper.
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter } from '../../src/core/writer.ts';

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
// The other five paired fixtures are reserved for the rest of this task, with
// real registry/request prefixes. A semantic refusal must happen even when an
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
