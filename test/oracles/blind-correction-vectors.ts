// What a blind correction's key and salt must be, whatever writes it: Part 4, section 7 (*Keys*, *A salt*)
// and section 20; Part 1, sections 10 and 11; Part 8, section 5, section 10 (*Restores*) and section 11 (B13).
// Written from the specification and the designer's ruling (issue #25), without the engine. M1.13 binds the
// writer to `Campaign`; blind-correction.test.ts runs a small reference and broken copies of it.
import { deepStrictEqual, notStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Entry {
  readonly seq: number;
  readonly kind: string;
  readonly class: unknown;
  readonly audience: unknown;
  readonly key?: string;
  readonly request?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** An admission or a receipt, as the ledger holds it (Part 8, section 4). */
export interface LedgerRecord {
  readonly position: { readonly commit: number };
  readonly kind: string;
  readonly token?: string;
  readonly generation?: number;
}

/** The steward's request: what he corrects, as the correction's payload will hold it, less any salt. */
export interface Request {
  readonly token: string;
  readonly generation: number;
  readonly correction: Readonly<Record<string, unknown>>;
}

/** A reply, without the marking that says it is replayed; or a status of the transport; or nothing, the engine killed. */
export type Answer = { readonly reply: unknown } | { readonly status: string } | 'killed';

/** The engine killed at the correction's commit, then opened again. */
export type Fault = 'before it is durable' | 'after it is durable, the reply lost';

export const READERS = ['narrator', 'preparer', 'player'] as const;
export type Reader = (typeof READERS)[number];

/** A campaign in play whose book already holds a blind entry, and a patent one the player's character perceived. */
export interface Campaign {
  readonly blind: number;
  readonly patent: number;
  generation(): number;
  submit(request: Request, fault?: Fault): Promise<Answer>;
  /** The steward's status question about his own token. */
  ask(token: string): Promise<Answer>;
  book(): Promise<readonly Entry[]>;
  /** Every admission and receipt of a token. */
  records(token: string): Promise<readonly LedgerRecord[]>;
  /** Everything a reader is given of the book, from the start. */
  received(reader: Reader): Promise<unknown>;
  /** Opens a session and takes its checked copy; the function restores that copy in a new generation and opens it. */
  copy(): Promise<() => Promise<void>>;
}

export type CorrectionsUnderTest = (seed: Uint8Array) => Promise<Campaign>;

export const vectors = JSON.parse(readFileSync(new URL('../vectors/corrections/blind.json', import.meta.url), 'utf8')) as {
  readonly source: { readonly commit: string };
  readonly cases: readonly {
    readonly seed: string; readonly generation: number; readonly token: string; readonly key: string; readonly salt: string;
  }[];
};

export const keyOf = (generation: number, token: string): string => JSON.stringify(['z1', 'correction', generation, token]);
export const saltOf = (secret: Uint8Array, key: string): string =>
  createHmac('sha256', secret).update(`atra-zero:salt\0${key}`).digest('hex').slice(0, 32);

const SEED = Uint8Array.from({ length: 32 }, (_, i) => i);
const [A, B, C] = ['steward-correction-0001', 'steward-correction-0002', 'steward-correction-0003'] as const;

export const clarify = (concerns: number, text = 'The cause was otherwise.'): Request['correction'] =>
  ({ does: 'clarify', concerns: [concerns], speaks_of: { day: '1495-09-16' }, text });
const request = (c: Campaign, token: string, correction = clarify(c.blind)): Request => ({ token, generation: c.generation(), correction });

const written = async (c: Campaign, token: string): Promise<readonly Entry[]> => (await c.book()).filter((e) => e.request === token);
const projections = async (c: Campaign): Promise<unknown[]> => {
  const all = [];
  for (const reader of READERS) all.push(structuredClone(await c.received(reader)));
  return all;
};
const replied = (answer: Answer): unknown => {
  ok(answer !== 'killed' && 'reply' in answer, `no reply: ${JSON.stringify(answer)}`);
  return answer.reply;
};
const refused = (answer: Answer, status: string): void => deepStrictEqual(answer, { status });

/** The one entry a blind correction wrote, admitted and answered in one commit of the generation given. */
async function holds(c: Campaign, seed: Uint8Array, { token, generation, correction }: Request): Promise<Entry> {
  const entries = await written(c, token);
  strictEqual(entries.length, 1, `${token} is written once`);
  const entry = entries[0]!;
  const { salt, ...payload } = entry.payload;
  deepStrictEqual([entry.kind, entry.class, entry.audience, payload], ['correction', 'blind', { none: true }, correction]);
  strictEqual(entry.key, keyOf(generation, token));
  strictEqual(salt, saltOf(seed, keyOf(generation, token)));
  const records = await c.records(token);
  deepStrictEqual(records.map((r) => [r.kind, r.generation]), [['admission', generation], ['receipt', generation]]);
  strictEqual(records[0]!.position.commit, records[1]!.position.commit, 'admitted and answered in one commit');
  return entry;
}

const checks: Readonly<Record<string, (start: CorrectionsUnderTest) => Promise<void>>> = {
  async 'each recorded salt is the one written'(start) {
    for (const v of vectors.cases) {
      if (v.generation !== 1) continue; // A campaign begins in generation 1; the restores below reach later ones.
      const seed = Uint8Array.from(Buffer.from(v.seed, 'hex'));
      const c = await start(seed);
      replied(await c.submit(request(c, v.token)));
      const entry = await holds(c, seed, request(c, v.token));
      deepStrictEqual([entry.key, entry.payload['salt']], [v.key, v.salt]);
    }
  },

  async 'two corrections of one blind entry, in the same words, have their own keys and salts'(start) {
    const c = await start(SEED);
    replied(await c.submit(request(c, A)));
    replied(await c.submit(request(c, B)));
    const [a, b] = [await holds(c, SEED, request(c, A)), await holds(c, SEED, request(c, B))];
    notStrictEqual(a.key, b.key);
    notStrictEqual(a.payload['salt'], b.payload['salt']);
  },

  async 'an exact resend gets the same reply and writes nothing; another request on its token is refused'(start) {
    const c = await start(SEED);
    const reply = replied(await c.submit(request(c, A)));
    const book = structuredClone(await c.book());
    deepStrictEqual(replied(await c.submit(request(c, A))), reply);
    deepStrictEqual(replied(await c.ask(A)), reply);
    refused(await c.submit(request(c, A, clarify(c.blind, 'Other words.'))), 'token-mismatch');
    deepStrictEqual(await c.book(), book);
    await holds(c, SEED, request(c, A));
  },

  async 'a commit interrupted before it is durable leaves nothing, and its resend has the same key and salt'(start) {
    const c = await start(SEED);
    const book = structuredClone(await c.book());
    strictEqual(await c.submit(request(c, A), 'before it is durable'), 'killed');
    deepStrictEqual([await c.book(), await c.records(A)], [book, []]);
    refused(await c.ask(A), 'unknown');
    replied(await c.submit(request(c, A)));
    await holds(c, SEED, request(c, A));
  },

  async 'a durable commit whose reply was lost is answered from its receipt'(start) {
    const c = await start(SEED);
    strictEqual(await c.submit(request(c, A), 'after it is durable, the reply lost'), 'killed');
    const entry = structuredClone(await holds(c, SEED, request(c, A)));
    deepStrictEqual(replied(await c.submit(request(c, A))), replied(await c.ask(A)));
    deepStrictEqual(await holds(c, SEED, request(c, A)), entry);
  },

  async 'a restored copy keeps the correction it holds, under its original generation'(start) {
    const c = await start(SEED);
    const original = request(c, A);
    const reply = replied(await c.submit(original));
    const restore = await c.copy();
    const before = structuredClone([await holds(c, SEED, original), await c.records(A)]);
    await restore();
    ok(c.generation() > original.generation);
    deepStrictEqual([await holds(c, SEED, original), await c.records(A)], before);
    deepStrictEqual(replied(await c.ask(A)), reply);
    refused(await c.submit(original), 'generation-changed');
    // A new correction names the new generation.
    replied(await c.submit(request(c, C)));
    await holds(c, SEED, request(c, C));
    deepStrictEqual([await holds(c, SEED, original), await c.records(A)], before);
  },

  async 'a restored copy without the correction has none of it, and submitting it again is a new request'(start) {
    const c = await start(SEED);
    const restore = await c.copy();
    const original = request(c, A);
    replied(await c.submit(original));
    const lost = await holds(c, SEED, original);
    await restore();
    deepStrictEqual([await written(c, A), await c.records(A)], [[], []]);
    refused(await c.submit(original), 'generation-changed');
    deepStrictEqual([await written(c, A), await c.records(A)], [[], []]);
    replied(await c.submit(request(c, B)));
    notStrictEqual((await holds(c, SEED, request(c, B))).payload['salt'], lost.payload['salt']);
  },

  async 'no model and no player receives anything of a blind correction'(start) {
    const c = await start(SEED);
    const before = await projections(c);
    replied(await c.submit(request(c, A)));
    deepStrictEqual(await projections(c), before);
    strictEqual(await c.submit(request(c, B), 'after it is durable, the reply lost'), 'killed');
    replied(await c.submit(request(c, B)));
    deepStrictEqual(await projections(c), before);
    // The comparison can see a correction: a patent one reaches the narrator and the player, with no salt.
    replied(await c.submit(request(c, C, clarify(c.patent))));
    const after = await projections(c);
    for (const reader of ['narrator', 'player'] as const) {
      const i = READERS.indexOf(reader);
      notStrictEqual(JSON.stringify(after[i]), JSON.stringify(before[i]), `${reader} receives a patent correction`);
    }
    strictEqual(Object.hasOwn((await written(c, C))[0]!.payload, 'salt'), false);
  },
};

/** Each check by name, to be run as a test of its own. */
export const blindCorrectionChecks = Object.entries(checks);


// M1.AMCo: B13 envelope oracle. Inputs are book slices, not an engine-produced
// expectation. The binding establishes the described prefix lawfully and reports
// actual durable entries, ledger records and commits (not values from the case).
export interface CorrectionWriteCase {
  readonly name: string;
  readonly generation: number;
  readonly request: Request;
  readonly scene: number | null;
  readonly first: number;
  readonly setup: string;
  readonly expectedClass: unknown;
  readonly expectedAudience: unknown;
}
const day = { day: '1495-09-16' };
const text = 'The cause was otherwise.';
const pair = { present: [{ who: 'lienhart' }, { who: 'barbara' }] };
const one = { present: [{ who: 'lienhart' }] };
const none = { none: true };
const writeCase = (name: string, setup: string, correction: Request['correction'], scene: number | null,
  first: number, expectedClass: unknown, expectedAudience: unknown): CorrectionWriteCase => ({
  name, setup, scene, first, generation: 1, request: { token: 'steward-correction-' + name, generation: 1, correction },
  expectedClass, expectedAudience,
});
export const correctionWriteCases: readonly CorrectionWriteCase[] = [
  writeCase('blind', 'Between scenes; #1 is blind with no audience. No other entry is written.',
    { does: 'clarify', concerns: [1], speaks_of: day, text }, null, 2, 'blind', none),
  writeCase('patent', 'Scene #10 is open; #11 and #12 are patent with Lienhart and Barbara present, with different marks. #13 narrows #11 to Lienhart. No other entry is written.',
    { does: 'clarify', concerns: [11, 12], speaks_of: day, text }, 10, 14, 'patent', one),
  writeCase('sealed', 'Scene #10 is open; #11 is patent with both characters present, #12 sealed with no audience (e.g. a prepared bond).',
    { does: 'clarify', concerns: [11, 12], speaks_of: day, text }, 10, 13, 'sealed', none),
  writeCase('nested', 'Scene #10 is open; #11 is patent with both present, #12 is a lawful patent correction of #11 with both present and no envelope cites. No narrowing yet.',
    { does: 'clarify', concerns: [12], speaks_of: day, text }, 10, 13, 'patent', pair),
  writeCase('fault', 'Between scenes; #1 is patent with Lienhart present. Its acted-on choice stands.',
    { does: 'fault', concerns: [1], speaks_of: day, text, remedy: 'stands' }, null, 2, 'patent', one),
  writeCase('narrow', 'Scene #10 is open; #11 is patent with both present. This narrowing excludes Barbara going forward, not from the written audience at the correction position.',
    { does: 'narrow', concerns: [11], speaks_of: day, text, narrows: { entry: 11, to: ['lienhart'] } }, 10, 12, 'patent', pair),
  writeCase('void', 'Between scenes; #1 is a patent source with Lienhart present; record bond-1 exists and is withdrawn from reckoning only from this position.',
    { does: 'amend', concerns: [1], speaks_of: day, text, voids: [{ record: 'bond-1', why: 'Entered twice.' }] }, null, 2, 'patent', one),
];

export interface CorrectionWriteObservation {
  readonly entries: readonly (Entry & { readonly batch: number; readonly writer: string; readonly fiction: unknown; readonly scene?: number | null; readonly cites?: unknown })[];
  readonly entryCommit: number;
  readonly records: readonly LedgerRecord[];
  /** The prefix before and after the write, not including the new batch. */
  readonly prefixBefore: unknown;
  readonly prefixAfter: unknown;
}
export type CorrectionWriteUnderTest = (c: CorrectionWriteCase, seed: Uint8Array, fault?: Fault) => Promise<CorrectionWriteObservation>;
/** The binding runs the case (and if interrupted, its resend) before taking this observation. */
export function checkCorrectionWrite(c: CorrectionWriteCase, seed: Uint8Array, o: CorrectionWriteObservation): void {
  strictEqual(o.entries.length, 1, 'one correction; these M1 cases have no enter returns');
  const e = o.entries[0]!;
  deepStrictEqual([e.seq, e.batch, e.kind, e.writer, e.request, e.fiction, e.scene],
    [c.first, c.first, 'correction', 'steward', c.request.token, c.request.correction['speaks_of'], c.scene], 'B13 envelope');
  deepStrictEqual(e.class, c.expectedClass);
  // Present audiences are sets of people/crowds; marks are not inherited.
  const aud = (x: unknown): unknown => {
    if (x !== null && typeof x === 'object' && 'present' in x && Array.isArray(x.present)) {
      return { present: x.present.map(p => JSON.stringify(p)).sort() };
    }
    return x;
  };
  deepStrictEqual(aud(e.audience), aud(c.expectedAudience), 'written audience');
  ok(!Object.hasOwn(e, 'cites'), 'B13 cites in payload only');
  if (c.expectedClass === 'blind') {
    const key = keyOf(c.generation, c.request.token);
    strictEqual(e.key, key);
    deepStrictEqual(e.payload, { ...c.request.correction, salt: saltOf(seed, key) });
  } else {
    ok(!Object.hasOwn(e, 'key'), 'key only for blind correction');
    deepStrictEqual(e.payload, c.request.correction, 'request unchanged, no salt');
  }
  deepStrictEqual(o.records.map(r => [r.kind, r.token, r.generation, r.position.commit]),
    [['admission', c.request.token, c.generation, o.entryCommit], ['receipt', c.request.token, c.generation, o.entryCommit]], 'B13 atomicity');
  deepStrictEqual(o.prefixAfter, o.prefixBefore, 'correction never rewrites earlier entries');
}
