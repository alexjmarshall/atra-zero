// M1.10: requests, admissions and receipts (Part 8, section 5). Each commit the desk
// writes is also run through the ledger fold, so the tests check it against P8-I5 too.
import { deepStrictEqual, rejects, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { EntryDraft } from '../../src/core/book.ts';
import { canonicalJson, type Json } from '../../src/core/canonical.ts';
import { conformanceSecrets } from '../../src/core/draw.ts';
import type { Receipt } from '../../src/core/ledger.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import type { Sender } from '../../src/core/ports/transport.ts';
import { acknowledgement, heldReply, RequestDesk, RequestUnserved, type OperationHandler, type RequestContext } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { MemoryStore } from '../../src/core/testing/memory-store.ts';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { WriteFailed } from '../../src/core/ports/store.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const genesis = canonicalJson({ campaign: 'a test of requests' });
const WRITTEN = '2026-12-05T09:00:00Z';
const alex: Sender = { party: 'relay', campaign: 'p05', player: 'alex' };
const bea: Sender = { party: 'relay', campaign: 'p05', player: 'bea' };
const said = (text: string, declares?: Json): EntryDraft => ({
  kind: 'said', writer: 'relay', class: { close: 'alex' }, audience: { present: [{ who: 'lienhart' }] },
  fiction: { day: '1495-09-16', minute: 600 }, payload: { player: 'alex', character: 'lienhart', text, ...(declares === undefined ? {} : { declares }) },
});
/** His said entry: a tap alone's holds its declaration. */
const spoken = ({ request }: RequestContext): EntryDraft => said(String(request.payload.text), request.payload.text === '' ? request.payload.declares : undefined);
// The sender's answer is its acknowledgement (Part 8, section 5): the shared renderer, every batch permitted here.
const render = (r: Receipt): string => acknowledgement(r, () => true);
const wrote = (token: string, batches: number[], generation = 1): string => canonicalJson({ token, generation, answer: 'wrote', batches });

/** A message that writes its said entry and is answered by its own receipt (B1). */
function messages(calls: string[] = [], hold?: Promise<void>): OperationHandler {
  return {
    async serve(ctx) {
      calls.push(ctx.request.token);
      if (hold !== undefined) await hold;
      await ctx.write({ entries: [spoken(ctx)], settle: { answer: 'wrote' }, written: WRITTEN });
    },
    render,
  };
}

async function setup(handler: OperationHandler, store = new MemoryStore(genesis)) {
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: { characterOf: (p: string) => (p === 'alex' ? 'lienhart' : undefined) } });
  const fold = new LedgerFold(schemas);
  const watched = { write: async (order: WriteOrder) => {
    const w = await writer.write(order);
    const [stored] = await store.commits(w.commit, w.commit);
    deepStrictEqual(fold.take(stored!), [], `commit ${w.commit} is lawful`);
    return w;
  } };
  const desk = new RequestDesk({ writer: watched, generation: () => 1, operations: new Map([['message', handler]]) });
  return { store, writer, fold, desk };
}
// By default a tap and nothing else: the one message that may stay open after its first commit, for its step (Part 8, section 5).
const msg = (token: string, text = '', sender = alex, generation = 1) =>
  ({ sender, generation, token, operation: 'message', payload: canonicalJson({ character: 'lienhart', text, declares: { stop: 1, pass: true } }) });

test('a fresh request is admitted with its first commit and answered by its receipt, naming its batch', async () => {
  const { store, fold, desk } = await setup(messages());
  const answer = await desk.request(msg('aaaaaaaaaaaaaaaa'));
  deepStrictEqual(answer, { kind: 'reply', body: wrote('aaaaaaaaaaaaaaaa', [1]) });
  const [c] = await store.commits(1, 1);
  strictEqual(c!.records.length, 2);
  const r = fold.state.requests.get('aaaaaaaaaaaaaaaa')!;
  strictEqual(r.admission.sender.player, 'alex');
  strictEqual(r.receipt?.as_of, 1);
  strictEqual(JSON.parse(c!.entries[0]!.text).request, 'aaaaaaaaaaaaaaaa');
});

test('an exact resend gets the same reply and writes nothing; one worker serves one claim', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const { store, desk } = await setup(messages(calls, new Promise((r) => (release = r))));
  const first = desk.request(msg('bbbbbbbbbbbbbbbb'));
  const again = desk.request(msg('bbbbbbbbbbbbbbbb'));
  release();
  deepStrictEqual(await again, await first);
  deepStrictEqual(await desk.request(msg('bbbbbbbbbbbbbbbb')), await first);
  deepStrictEqual(calls, ['bbbbbbbbbbbbbbbb']);
  strictEqual((await store.head()).commit, 1);
});

test('a claimed token from another sender is token-foreign; with another digest, token-mismatch; neither writes', async () => {
  const { store, desk } = await setup(messages());
  await desk.request(msg('cccccccccccccccc'));
  deepStrictEqual(await desk.request(msg('cccccccccccccccc', '', bea)), { kind: 'status', status: 'token-foreign' });
  deepStrictEqual(await desk.request(msg('cccccccccccccccc', 'I look down.')), { kind: 'status', status: 'token-mismatch' });
  strictEqual((await store.head()).commit, 1);
});

test('a request of another generation is generation-changed, before its token is looked at', async () => {
  const { store, desk } = await setup(messages());
  deepStrictEqual(await desk.request(msg('dddddddddddddddd', 'x', alex, 2)), { kind: 'status', status: 'generation-changed' });
  strictEqual((await store.head()).commit, 0);
});

test('status questions: answered with the reply, open waits, unknown for no admission or another sender', async () => {
  let release!: () => void;
  const { desk } = await setup(messages([], new Promise((r) => (release = r))));
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token: 'eeeeeeeeeeeeeeee' }), { kind: 'token', state: 'unknown' });
  const req = desk.request(msg('eeeeeeeeeeeeeeee'));
  const asked = desk.status({ sender: alex, generation: 1, token: 'eeeeeeeeeeeeeeee' });
  deepStrictEqual(await desk.status({ sender: bea, generation: 1, token: 'eeeeeeeeeeeeeeee' }), { kind: 'token', state: 'unknown' });
  release();
  deepStrictEqual(await asked, await req);
});

test('a write that fails before admission leaves nothing: engine-fault, then unknown, and a resend is served afresh', async () => {
  class Failing extends MemoryStore {
    fail = true;
    override async commit(plan: Parameters<MemoryStore['commit']>[0]) {
      if (this.fail) { this.fail = false; throw new WriteFailed('disk full'); }
      return super.commit(plan);
    }
  }
  const store = new Failing(genesis);
  const { writer, desk } = await setup(messages(), store);
  deepStrictEqual(await desk.request(msg('ffffffffffffffff')), { kind: 'status', status: 'engine-fault' });
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token: 'ffffffffffffffff' }), { kind: 'token', state: 'unknown' });
  await writer.reopen();
  deepStrictEqual(await desk.request(msg('ffffffffffffffff')), { kind: 'reply', body: wrote('ffffffffffffffff', [1]) });
});

test('a request of several commits: admission on the first, the token on every batch, one receipt naming all', async () => {
  const stepper: OperationHandler = {
    async serve(ctx) {
      await ctx.write({ entries: [spoken(ctx)], written: WRITTEN });
      await ctx.write({ entries: [said('two')], settle: { answer: 'wrote' }, written: WRITTEN });
    },
    render,
  };
  const { store, fold, desk } = await setup(stepper);
  deepStrictEqual(await desk.request(msg('gggggggggggggggg')), { kind: 'reply', body: wrote('gggggggggggggggg', [1, 2]) });
  const commits = await store.commits(1, 2);
  deepStrictEqual(commits.map((c) => c.records.map((r) => JSON.parse(r.text).kind)), [['admission'], ['receipt']]);
  deepStrictEqual(fold.state.requests.get('gggggggggggggggg')!.receipt?.batches, [1, 2]);
});

test('a refusal in the ledger alone: admission and refused receipt in one commit, no batch, reply held whole', async () => {
  const refusing: OperationHandler = {
    async serve(ctx) {
      await ctx.write({ settle: { answer: 'refused', reply: { refused: [{ code: 'quotation-malformed', path: '/text', stands_if: 'A closing mark for the quotation opened with “.' }] } }, written: WRITTEN });
    },
    render,
  };
  const { store, fold, desk } = await setup(refusing);
  const answer = await desk.request(msg('hhhhhhhhhhhhhhhh', 'I say "hello.'));
  deepStrictEqual(desk.failures, []);
  const refused = [{ code: 'quotation-malformed', path: '/text', stands_if: 'A closing mark for the quotation opened with “.' }];
  deepStrictEqual(answer, { kind: 'reply', body: canonicalJson({ token: 'hhhhhhhhhhhhhhhh', generation: 1, answer: 'refused', refused }) });
  // The preparer's own refusals list is still the receipt's reply, held whole.
  strictEqual(heldReply(fold.state.requests.get('hhhhhhhhhhhhhhhh')!.receipt!), canonicalJson({ refused }));
  const [c] = await store.commits(1, 1);
  strictEqual(c!.entries.length, 0);
  deepStrictEqual(await desk.request(msg('hhhhhhhhhhhhhhhh', 'I say "hello.')), answer);
});

test('a gate refuses a fresh request with a status, claiming and writing nothing', async () => {
  const gated: OperationHandler = { ...messages(), gate: () => 'attempt-closed' };
  const { store, desk } = await setup(gated);
  deepStrictEqual(await desk.request(msg('iiiiiiiiiiiiiiii')), { kind: 'status', status: 'attempt-closed' });
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token: 'iiiiiiiiiiiiiiii' }), { kind: 'token', state: 'unknown' });
  strictEqual((await store.head()).commit, 0);
});

test('an operation nobody serves, or a payload that is not a JSON object, is refused to the caller and claims nothing', async () => {
  const { store, desk } = await setup(messages());
  await rejects(desk.request({ ...msg('jjjjjjjjjjjjjjjj'), operation: 'post' }), RequestUnserved);
  await rejects(desk.request({ ...msg('jjjjjjjjjjjjjjjj'), payload: '[1]' }), RequestUnserved);
  strictEqual((await store.head()).commit, 0);
});

test('a desk seeded from the fold answers a resend from the stored receipt, and resumes an open request', async () => {
  const half: OperationHandler = {
    async serve(ctx) {
      if (!ctx.admitted) { await ctx.write({ entries: [spoken(ctx)], written: WRITTEN }); throw new Error('killed'); }
      await ctx.write({ entries: [said('two')], settle: { answer: 'wrote' }, written: WRITTEN });
    },
    render,
  };
  const first = await setup(half);
  void first.desk.request(msg('kkkkkkkkkkkkkkkk'));
  await new Promise((r) => setTimeout(r, 10));
  // The engine opens again on the same store.
  const store = first.store;
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: { characterOf: (p: string) => (p === 'alex' ? 'lienhart' : undefined) } });
  const fold = new LedgerFold(schemas);
  for (const c of await store.commits(1, (await store.head()).commit)) deepStrictEqual(fold.take(c), []);
  const desk = new RequestDesk({ writer, generation: () => 1, operations: new Map([['message', half]]) });
  desk.seed(fold.state);
  strictEqual(fold.state.requests.get('kkkkkkkkkkkkkkkk')?.receipt, undefined);
  const reply = { kind: 'reply', body: wrote('kkkkkkkkkkkkkkkk', [1, 2]) };
  deepStrictEqual(await desk.resume('kkkkkkkkkkkkkkkk'), reply);
  deepStrictEqual(await desk.request(msg('kkkkkkkkkkkkkkkk')), reply);
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token: 'kkkkkkkkkkkkkkkk' }), reply);
  // A desk seeded after the answer gives it from the stored receipt, writing nothing.
  const head = (await store.head()).commit;
  const fold2 = new LedgerFold(schemas);
  for (const c of await store.commits(1, head)) deepStrictEqual(fold2.take(c), []);
  const desk2 = new RequestDesk({ writer, generation: () => 1, operations: new Map([['message', half]]) });
  desk2.seed(fold2.state);
  deepStrictEqual(await desk2.request(msg('kkkkkkkkkkkkkkkk')), reply);
  deepStrictEqual(await desk2.request(msg('kkkkkkkkkkkkkkkk', 'other')), { kind: 'status', status: 'token-mismatch' });
  strictEqual((await store.head()).commit, head);
});

// M1.10 round 0 (reviews/M1.10-r0-sol.md): regressions for each finding.

test('M1.10-r0-F1: a known token gets its status in order, whatever unserved operation or payload a resend carries', async () => {
  let release!: () => void;
  const { store, desk } = await setup(messages([], new Promise((r) => (release = r))));
  const open = desk.request(msg('llllllllllllllll'));
  const check = async () => {
    deepStrictEqual(await desk.request({ ...msg('llllllllllllllll', 'x', alex, 2), operation: 'post' }), { kind: 'status', status: 'generation-changed' });
    deepStrictEqual(await desk.request({ ...msg('llllllllllllllll', 'x', alex, 2), payload: '[1]' }), { kind: 'status', status: 'generation-changed' });
    deepStrictEqual(await desk.request({ ...msg('llllllllllllllll', 'x', bea), operation: 'post' }), { kind: 'status', status: 'token-foreign' });
    deepStrictEqual(await desk.request({ ...msg('llllllllllllllll', 'x', bea), payload: 'not json' }), { kind: 'status', status: 'token-foreign' });
    deepStrictEqual(await desk.request({ ...msg('llllllllllllllll'), operation: 'post' }), { kind: 'status', status: 'token-mismatch' });
    deepStrictEqual(await desk.request({ ...msg('llllllllllllllll'), payload: '[1]' }), { kind: 'status', status: 'token-mismatch' });
  };
  await check(); // while open
  release();
  const answer = await open;
  await check(); // once answered
  deepStrictEqual(await desk.request(msg('llllllllllllllll')), answer);
  strictEqual((await store.head()).commit, 1);
});

/** Leaves an admitted request open in the store (its worker failed after its first commit), then opens a fresh desk on it. */
async function leftOpen(token: string, handler: OperationHandler) {
  const half: OperationHandler = {
    async serve(ctx) { await ctx.write({ entries: [spoken(ctx)], written: WRITTEN }); throw new Error('killed'); },
    render,
  };
  const first = await setup(half);
  await first.desk.request(msg(token));
  const store = first.store;
  const writer = await BookWriter.open({ store, schemas, secrets: conformanceSecrets(), registry: { characterOf: (p: string) => (p === 'alex' ? 'lienhart' : undefined) } });
  const fold = new LedgerFold(schemas);
  for (const c of await store.commits(1, (await store.head()).commit)) deepStrictEqual(fold.take(c), []);
  const desk = new RequestDesk({ writer, generation: () => 1, operations: new Map([['message', handler]]) });
  desk.seed(fold.state);
  return { store, desk };
}

test('M1.10-r0-F2: one worker serves a resumed claim, however often it is resumed or resent', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const { store, desk } = await leftOpen('mmmmmmmmmmmmmmmm', messages(calls, new Promise((r) => (release = r))));
  const a = desk.resume('mmmmmmmmmmmmmmmm');
  const b = desk.resume('mmmmmmmmmmmmmmmm');
  const c = desk.request(msg('mmmmmmmmmmmmmmmm'));
  await new Promise((r) => setTimeout(r, 10));
  const d = desk.resume('mmmmmmmmmmmmmmmm');
  release();
  const reply = { kind: 'reply', body: wrote('mmmmmmmmmmmmmmmm', [1, 2]) };
  for (const p of [a, b, c, d]) deepStrictEqual(await p, reply);
  deepStrictEqual(await desk.resume('mmmmmmmmmmmmmmmm'), reply);
  deepStrictEqual(calls, ['mmmmmmmmmmmmmmmm']);
  strictEqual((await store.head()).commit, 2);
});

test('M1.10-r0-F3: after a known failure leaves a claim open, a recovery worker settles it and its receipt answers every later resend', async () => {
  let fails = true;
  const flaky: OperationHandler = {
    async serve(ctx) {
      if (fails) { fails = false; await ctx.write({ entries: [spoken(ctx)], written: WRITTEN }); throw new Error('a known failure'); }
      await ctx.write({ entries: [said('two')], settle: { answer: 'wrote' }, written: WRITTEN });
    },
    render,
  };
  const { store, desk } = await setup(flaky);
  const token = 'nnnnnnnnnnnnnnnn';
  deepStrictEqual(await desk.request(msg(token)), { kind: 'status', status: 'engine-fault' });
  // Open in the store, with no worker: a resend gets the fault, a status question says open.
  deepStrictEqual(await desk.request(msg(token)), { kind: 'status', status: 'engine-fault' });
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token }), { kind: 'token', state: 'open' });
  const reply = { kind: 'reply', body: wrote('nnnnnnnnnnnnnnnn', [1, 2]) };
  deepStrictEqual(await desk.resume(token), reply);
  deepStrictEqual(await desk.request(msg(token)), reply);
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token }), reply);
  strictEqual((await store.head()).commit, 2);
  strictEqual(desk.failures.length, 1);
});

test('M1.10-r0-F4: an exact resend of an open submission meets its gate after the identity checks; a receipt outranks it', async () => {
  let closed = false;
  let release!: () => void;
  const gated: OperationHandler = { ...messages([], new Promise((r) => (release = r))), gate: () => (closed ? 'attempt-closed' : undefined) };
  const { store, desk } = await setup(gated);
  const token = 'oooooooooooooooo';
  const first = desk.request(msg(token));
  closed = true;
  // At once, not once the open worker finishes (which here it never would before release).
  const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<'pending'>((r) => setTimeout(() => r('pending'), 50))]);
  deepStrictEqual(await soon(desk.request(msg(token))), { kind: 'status', status: 'attempt-closed' });
  deepStrictEqual(await desk.request(msg(token, 'x', bea)), { kind: 'status', status: 'token-foreign' });
  deepStrictEqual(await desk.request(msg(token, 'other')), { kind: 'status', status: 'token-mismatch' });
  // Its gate is judged again at its turn (M1.F1.1-r0-F1), so it is open when the first commit is made, and closed after it.
  closed = false;
  release();
  const answer = await first;
  strictEqual(answer.kind, 'reply');
  closed = true;
  deepStrictEqual(await desk.request(msg(token)), answer);
  strictEqual((await store.head()).commit, 1);
});

test('M1.F1.1-r0-F1: a fresh request whose gate has closed by its turn is answered its status, claims and writes nothing, and is no failure', async () => {
  let closed = false;
  let release!: () => void;
  const { store, desk } = await setup({ ...messages([], new Promise((r) => (release = r))), gate: () => (closed ? 'attempt-closed' : undefined) });
  const token = 'qqqqqqqqqqqqqqqq';
  const first = desk.request(msg(token));
  closed = true;
  release();
  deepStrictEqual(await first, { kind: 'status', status: 'attempt-closed' });
  strictEqual((await store.head()).commit, 0);
  deepStrictEqual(await desk.status({ sender: alex, generation: 1, token }), { kind: 'token', state: 'unknown' });
  deepStrictEqual(desk.failures, []);
  closed = false;
  strictEqual((await desk.request(msg(token))).kind, 'reply', 'the token was not claimed: it may be used');
});

const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<'pending'>((r) => setTimeout(() => r('pending'), 50))]);
const records = async (store: MemoryStore) => (await store.commits(1, (await store.head()).commit)).flatMap((c) => c.records.map((r) => JSON.parse(r.text).kind));

test('M1.10-r1-F1: a handler that throws at once, before returning its promise, gives its waiters the fault; a later resume settles it', async () => {
  let first = true;
  const sync: OperationHandler = {
    serve(ctx) {
      if (first) { first = false; throw new Error('a known failure'); }
      return ctx.write({ entries: [said('two')], settle: { answer: 'wrote' }, written: WRITTEN }).then(() => undefined);
    },
    render,
  };
  const { store, desk } = await leftOpen('pppppppppppppppp', sync);
  const head = await store.head();
  deepStrictEqual(await soon(desk.resume('pppppppppppppppp')), { kind: 'status', status: 'engine-fault' });
  strictEqual(desk.failures.length, 1);
  deepStrictEqual(await store.head(), head);
  const reply = { kind: 'reply', body: wrote('pppppppppppppppp', [1, 2]) };
  deepStrictEqual(await soon(desk.resume('pppppppppppppppp')), reply);
  deepStrictEqual(await desk.request(msg('pppppppppppppppp')), reply);
  deepStrictEqual(await records(store), ['admission', 'receipt']);
});

test('M1.10-r1-F1: a handler that resumes its own token before its first await starts no second worker', async () => {
  let calls = 0;
  let nested: Promise<unknown> | undefined;
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  let desk!: RequestDesk;
  const reentrant: OperationHandler = {
    async serve(ctx) {
      calls++;
      if (calls === 1) nested = desk.resume('qqqqqqqqqqqqqqqq');
      await hold;
      await ctx.write({ entries: [said('two')], settle: { answer: 'wrote' }, written: WRITTEN });
    },
    render,
  };
  const left = await leftOpen('qqqqqqqqqqqqqqqq', reentrant);
  desk = left.desk;
  const outer = desk.resume('qqqqqqqqqqqqqqqq');
  await new Promise((r) => setTimeout(r, 10));
  strictEqual(calls, 1);
  release();
  const reply = { kind: 'reply', body: wrote('qqqqqqqqqqqqqqqq', [1, 2]) };
  deepStrictEqual(await outer, reply);
  deepStrictEqual(await nested, reply);
  strictEqual(calls, 1);
  strictEqual((await left.store.head()).commit, 2);
  deepStrictEqual(await records(left.store), ['admission', 'receipt']);
});

/** Fails its first worker with a known failure after `before` (sync throw, or after an await); settles on the second. */
function failsOnce(before: 'at-once' | 'after-await', calls: { n: number }): OperationHandler {
  return {
    serve(ctx) {
      calls.n++;
      if (calls.n === 1) {
        if (before === 'at-once') throw new Error('a known failure');
        return Promise.resolve().then(() => { throw new Error('a known failure'); });
      }
      return ctx.write({ entries: [said('two')], settle: { answer: 'wrote' }, written: WRITTEN }).then(() => undefined);
    },
    render,
  };
}
const drain = async (n = 50) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

for (const before of ['at-once', 'after-await'] as const) {
  test(`M1.10-r2-F1 (${before}): a resume awaited straight after a fault starts recovery; one admission, one receipt`, async () => {
    const calls = { n: 0 };
    const token = before === 'at-once' ? 'rrrrrrrrrrrrrrrr' : 'ssssssssssssssss';
    const { store, desk } = await leftOpen(token, failsOnce(before, calls));
    // Direct await, no race: the first resume's fault, then at once the recovery resume.
    const first = await desk.resume(token);
    deepStrictEqual(first, { kind: 'status', status: 'engine-fault' });
    const second = desk.resume(token);
    let settled: unknown = 'pending';
    void second.then((a) => (settled = a));
    await drain();
    const reply = { kind: 'reply', body: wrote(token, [1, 2]) };
    deepStrictEqual(settled, reply, 'the recovery resume is served without a further resume');
    strictEqual(calls.n, 2);
    strictEqual(desk.failures.length, 1);
    deepStrictEqual(await desk.request(msg(token)), reply);
    deepStrictEqual(await desk.status({ sender: alex, generation: 1, token }), reply);
    strictEqual(calls.n, 2);
    deepStrictEqual(await records(store), ['admission', 'receipt']);
  });

  test(`M1.10-r2-F1 (${before}): an exact resend and a status question at the fault boundary get the fault and open, and strand nothing`, async () => {
    const calls = { n: 0 };
    const token = before === 'at-once' ? 'tttttttttttttttt' : 'uuuuuuuuuuuuuuuu';
    const { store, desk } = await leftOpen(token, failsOnce(before, calls));
    const fault = { kind: 'status', status: 'engine-fault' };
    deepStrictEqual(await desk.resume(token), fault);
    // At once after the fault: no worker is reserved, so neither waits on a deferred nobody settles.
    let resend: unknown = 'pending';
    let asked: unknown = 'pending';
    void desk.request(msg(token)).then((a) => (resend = a));
    void desk.status({ sender: alex, generation: 1, token }).then((a) => (asked = a));
    await drain();
    deepStrictEqual(resend, fault);
    deepStrictEqual(asked, { kind: 'token', state: 'open' });
    strictEqual(calls.n, 1, 'neither starts a worker');
    const reply = { kind: 'reply', body: wrote(token, [1, 2]) };
    deepStrictEqual(await desk.resume(token), reply);
    strictEqual(calls.n, 2);
    deepStrictEqual(await records(store), ['admission', 'receipt']);
  });
}

test('M1.10-r2-F1: resumes racing a recovery after a fault still share one worker', async () => {
  const calls = { n: 0 };
  const token = 'vvvvvvvvvvvvvvvv';
  const { store, desk } = await leftOpen(token, failsOnce('after-await', calls));
  deepStrictEqual(await desk.resume(token), { kind: 'status', status: 'engine-fault' });
  const [a, b, c] = [desk.resume(token), desk.resume(token), desk.request(msg(token))];
  const reply = { kind: 'reply', body: wrote('vvvvvvvvvvvvvvvv', [1, 2]) };
  for (const p of [a, b, c]) deepStrictEqual(await p, reply);
  strictEqual(calls.n, 2);
  deepStrictEqual(await records(store), ['admission', 'receipt']);
});

test('an answer is sent as its acknowledgement, never as its receipt (Part 8, sections 5, 41 and 42)', () => {
  const position = { commit: 4, at: 7, n: 2 };
  const base = { position, kind: 'receipt', token: 'kkkkkkkkkkkkkkkk', generation: 3, as_of: 4 } as const;
  const head = { token: 'kkkkkkkkkkkkkkkk', generation: 3 };
  const refusals = [{ code: 'bad-option', path: '/tap', stands_if: 'It is among his answers.' }];
  const wrote: Receipt = { ...base, answer: 'wrote', batches: [5, 6, 7] };
  const cases: [string, string, unknown][] = [
    ['urn:atra:zero:crash:reply:wrote', acknowledgement(wrote, (b) => b !== 6), { ...head, answer: 'wrote', batches: [5, 7] }],
    ['urn:atra:zero:crash:reply:wrote', acknowledgement({ ...base, answer: 'wrote' }, () => true), { ...head, answer: 'wrote', batches: [] }],
    ['urn:atra:zero:crash:reply:refused', acknowledgement({ ...base, answer: 'refused', reply: { refused: refusals } }), { ...head, answer: 'refused', refused: refusals }],
    ['urn:atra:zero:crash:reply:operational', acknowledgement({ ...base, answer: 'operational', records: [position], reply: { done: 'granted' } }), { ...head, answer: 'operational', done: 'granted' }],
    ['urn:atra:zero:crash:reply:operational', acknowledgement({ ...base, answer: 'operational', reply: { done: 'acknowledged' } }), { ...head, answer: 'operational', done: 'acknowledged' }],
  ];
  for (const [id, text, want] of cases) {
    strictEqual(text, canonicalJson(want as Parameters<typeof canonicalJson>[0]), 'canonical, and only these fields');
    strictEqual(schemas.validate(id, JSON.parse(text)).valid, true, id);
  }
  throws(() => acknowledgement(wrote), /permitted batches/);
  throws(() => acknowledgement({ ...base, answer: 'refused', reply: { refused: [] } }), /no refusals/);
  throws(() => acknowledgement({ ...base, answer: 'operational', reply: {} }), /no result/);
  throws(() => acknowledgement({ ...base, answer: 'waiting' }), /M3/);
});
