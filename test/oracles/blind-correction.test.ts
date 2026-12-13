// A small reference that keeps a blind correction's rules, run through blind-correction-vectors.ts, and broken
// copies that each fail there. It is the steward's corrections alone: no writer, store or engine.
import { ok, rejects, strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import {
  blindCorrectionChecks, clarify, keyOf, saltOf, vectors,
  type Answer, type Campaign, type CorrectionsUnderTest, type Entry, type LedgerRecord, type Request,
} from './blind-correction-vectors.ts';

type Commit = { readonly entries: readonly Entry[]; readonly records: readonly LedgerRecord[]; readonly request?: Request };

/** What a broken copy does differently. */
interface Broken {
  readonly salt?: (seed: Uint8Array, request: Request, seq: number) => string;
  readonly key?: (request: Request) => string;
  readonly class?: string;
  readonly resendWrites?: boolean;
  readonly admissionFirst?: boolean;
  readonly restoreRekeys?: boolean;
  readonly resendAfterRestore?: boolean;
}

const none = { none: true };
const entry = (seq: number, kind: string, cls: string, audience: unknown, payload: Entry['payload']): Entry => ({ seq, kind, class: cls, audience, payload });

const reference = (broken: Broken = {}): CorrectionsUnderTest => async (seed): Promise<Campaign> => {
  let generation = 1;
  let store: Commit[] = [{
    entries: [
      entry(1, 'world', 'blind', none, { what: 'night' }),
      entry(2, 'shown', 'patent', { present: [{ who: 'lienhart' }] }, { text: 'A bench falls.' }),
    ],
    records: [],
  }];
  const book = (): Entry[] => store.flatMap((c) => c.entries);
  const find = (token: string): Commit | undefined => store.find((c) => c.request?.token === token);
  const replyOf = (c: Commit): Answer => ({ reply: { wrote: c.entries.map((e) => e.seq) } });

  const commitOf = (request: Request): Commit => {
    const { token, correction } = request;
    const concerned = book().filter((e) => (correction['concerns'] as number[]).includes(e.seq));
    const blind = concerned.some((e) => e.class === 'blind');
    const seq = book().length + 1;
    const key = broken.key?.(request) ?? keyOf(request.generation, token);
    const salt = broken.salt?.(seed, request, seq) ?? saltOf(seed, key);
    const made = blind
      ? { ...entry(seq, 'correction', broken.class ?? 'blind', none, { ...correction, salt }), key }
      : entry(seq, 'correction', 'patent', concerned[0]!.audience, correction);
    const at = { commit: store.length + 1 };
    return {
      request,
      entries: [{ ...made, request: token }],
      records: ['admission', 'receipt'].map((kind) => ({ kind, token, generation: request.generation, position: at })),
    };
  };

  return {
    blind: 1,
    patent: 2,
    generation: () => generation,
    async submit(request, fault) {
      if (request.generation !== generation && !broken.resendAfterRestore) return { status: 'generation-changed' };
      const held = find(request.token);
      if (held && !isDeepStrictEqual(held.request, request)) return { status: 'token-mismatch' };
      if (held && !broken.resendWrites) return replyOf(held);
      const commit = commitOf(request);
      if (fault === 'before it is durable') {
        if (broken.admissionFirst) store.push({ entries: [], records: commit.records.slice(0, 1) });
        return 'killed';
      }
      store.push(commit);
      return fault ? 'killed' : replyOf(commit);
    },
    async ask(token) {
      const held = find(token);
      return held ? replyOf(held) : { status: 'unknown' };
    },
    book: async () => book(),
    records: async (token) => store.flatMap((c) => c.records).filter((r) => r.token === token),
    received: async () => book().filter((e) => e.class === 'patent'),
    async copy() {
      store.push({ entries: [entry(book().length + 1, 'world', 'patent', none, { what: 'session' })], records: [] });
      const copied = structuredClone(store);
      return async () => {
        generation += 2; // An interrupted restore spent the generation between.
        store = structuredClone(copied);
        if (!broken.restoreRekeys) return;
        store = store.map((c) => (c.request ? {
          ...c,
          entries: c.entries.map((e) => {
            const key = keyOf(generation, c.request!.token);
            return { ...e, key, payload: { ...e.payload, salt: saltOf(seed, key) } };
          }),
        } : c));
      };
    },
  };
};

test("the recorded salts are the derivation's, each from its own key", () => {
  ok(/^[0-9a-f]{40}$/.test(vectors.source.commit));
  strictEqual(vectors.cases.length, 10);
  strictEqual(new Set(vectors.cases.map((v) => v.salt)).size, 10);
  for (const v of vectors.cases) {
    strictEqual(keyOf(v.generation, v.token), v.key);
    strictEqual(saltOf(Buffer.from(v.seed, 'hex'), v.key), v.salt);
  }
});

test('the corrections submitted here are lawful entries once salted', () => {
  const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
  const { key, salt, token } = vectors.cases[0]!;
  const envelope = {
    seq: 2, batch: 2, prev: '0'.repeat(64), written: '2026-12-04T08:00:00Z', request: token, key,
    kind: 'correction', writer: 'steward', class: 'blind', audience: none, fiction: { day: '1495-09-16' },
    payload: { ...clarify(1), salt },
  };
  strictEqual(schemas.validate('urn:atra:zero:book:entry', envelope).valid, true);
  strictEqual(schemas.validate('urn:atra:zero:book:entry', { ...envelope, payload: clarify(1) }).valid, false);
});

for (const [name, check] of blindCorrectionChecks) test(`a blind correction: ${name}`, () => check(reference()));

const confessional = Uint8Array.from({ length: 32 }, (_, i) => i + 32);
const faults: readonly (readonly [string, Broken, string])[] = [
  ['salts under the confessional key', { salt: (_, r) => saltOf(confessional, keyOf(r.generation, r.token)) }, 'each recorded salt'],
  ['salts from the entry number, not the key', { salt: (s, _, seq) => saltOf(s, String(seq)) }, 'a commit interrupted'],
  ['keys a correction by the entry it concerns', { key: (r) => JSON.stringify(['z1', 'correction', r.correction['concerns']]) }, 'two corrections'],
  ['leaves the generation out of the key', { key: (r) => keyOf(1, r.token) }, 'a restored copy keeps'],
  ['writes a resend again', { resendWrites: true }, 'an exact resend'],
  ['admits a correction before its entry', { admissionFirst: true }, 'a commit interrupted'],
  ['keys a restored correction anew', { restoreRekeys: true }, 'a restored copy keeps'],
  ['takes an earlier generation\'s request', { resendAfterRestore: true }, 'a restored copy without'],
  ['shows a blind correction', { class: 'patent' }, 'no model and no player'],
];
for (const [name, broken, caught] of faults) {
  test(`the checks have teeth: a writer that ${name} fails "${caught}"`, async () => {
    const check = blindCorrectionChecks.find(([title]) => title.startsWith(caught))?.[1];
    ok(check);
    await rejects(check(reference(broken)), { name: 'AssertionError' });
  });
}
