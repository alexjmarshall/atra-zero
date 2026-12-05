// R, part 1 (M1.23o): the reference for a request's life, run on every store boundary of two made-up schedules with
// every fault a store call can take, and judged by G. Expected values are worked from Part 8, section 5, by hand.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import { compare, digest, faults, judge, reference, type Request, type Schedule } from './request-reference.ts';

const said = (token: string, sender: string, payload: string, malformed?: boolean): Request =>
  ({ token, sender, operation: 'message', payload, ...(malformed ? { malformed } : {}) });

// Lienhart's table, Barbara's table and the steward's client. Identical words as a message from each (ruling #26).
const talk: Schedule = { name: 'talk', inputs: [
  { do: 'send', request: said('t-l1', 'lienhart', 'We ride at dawn.') },
  { do: 'send', request: said('t-b1', 'barbara', 'We ride at dawn.') },
  { do: 'send', request: said('t-l2', 'lienhart', '“Halt, he said.', true) },
  { do: 'send', request: said('t-l2', 'lienhart', '“Halt, he said.', true) },
  { do: 'send', request: said('t-l3', 'lienhart', '“Halt,” he said.') },
  { do: 'send', request: said('t-l1', 'barbara', 'We ride at dawn.') },
  { do: 'send', request: said('t-l1', 'lienhart', 'We ride at noon.') },
  { do: 'ask', sender: 'lienhart', token: 't-l2' },
  { do: 'ask', sender: 'barbara', token: 't-l2' },
  { do: 'ask', sender: 'lienhart', token: 't-l9' },
] };

const acts: Schedule = { name: 'acts', inputs: [
  { do: 'send', request: { token: 't-a1', sender: 'lienhart', operation: 'act', payload: 'strike' }, lose: 'reply' },
  { do: 'send', request: { token: 's-r1', sender: 'steward', operation: 'release', payload: 'finding 4' } },
  { do: 'world', releasable: true },
  { do: 'send', request: { token: 's-r1', sender: 'steward', operation: 'release', payload: 'finding 4' } },
  { do: 'send', request: { token: 's-r2', sender: 'steward', operation: 'release', payload: 'finding 4' } },
  { do: 'send', request: said('t-b2', 'barbara', 'I follow.'), lose: 'request' },
] };

describe('R, part 1: a request\'s life (Part 8, section 5)', () => {
  it('admits, answers and refuses as section 5 says, in the clean run', () => {
    const run = reference(talk);
    // Opening, then two said batches, one malformed refusal (no batch), one said batch.
    deepStrictEqual(run.store.map((c) => c.entries.map((e) => `${e.kind}:${e.token}`)), [[], ['said:t-l1'], ['said:t-b1'], [], ['said:t-l3']]);
    const refusal = run.store[3]!;
    deepStrictEqual(refusal.records.map((r) => r.kind), ['admission', 'receipt']);
    deepStrictEqual(refusal.records[1], { kind: 'receipt', token: 't-l2', generation: 1, answer: 'refused', batches: [], reply: 'quotation-malformed' });
    strictEqual((refusal.records[0] as { digest: string }).digest, digest('message', '“Halt, he said.'));
    const out = run.trace.map((s) => `${s.to} ${s.token} ${s.what} ${s.content}`);
    // The exact resend gets the same refusal, and only its sender gets it.
    strictEqual(out.filter((x) => x.startsWith('lienhart t-l2 reply')).length, 2);
    ok(!out.some((x) => x.startsWith('barbara t-l2 reply')));
    ok(out.includes('barbara t-l1 status token-foreign'));
    ok(out.includes('lienhart t-l1 status token-mismatch'));
    ok(out.some((x) => x.startsWith('lienhart t-l2 status answered')));
    ok(out.includes('barbara t-l2 status unknown'), 'a status question cannot name another sender');
    ok(out.includes('lienhart t-l9 status unknown'));
  });

  it('answers a resent refused release from its receipt, never from the world as it now stands', () => {
    const run = reference(acts);
    const r1 = run.trace.filter((s) => s.token === 's-r1').map((s) => s.content);
    strictEqual(r1.length, 2);
    strictEqual(r1[0], r1[1]);
    ok(r1[0]!.includes('release-pending'));
    ok(run.trace.find((s) => s.token === 's-r2')!.content.includes('granted'));
    // The act: admission with its batch, then the step's batch with the receipt naming both; its lost reply is
    // answered on the drain's resend, from the same receipt.
    deepStrictEqual(run.store[2]!.records, [{ kind: 'receipt', token: 't-a1', generation: 1, answer: 'wrote', batches: [1, 2], reply: 'stop completed' }]);
    deepStrictEqual(run.trace.filter((s) => s.token === 't-a1').map((s) => s.delivered), [false, true]);
    // The lost request was never admitted until it was resent.
    ok(run.trace.some((s) => s.token === 't-b2' && s.delivered));
  });

  for (const sc of [talk, acts]) {
    it(`holds G at every store boundary of ${sc.name}, with every fault`, () => {
      const clean = reference(sc);
      const fs = faults(sc);
      ok(fs.length >= 20);
      for (const f of fs) {
        const run = reference(sc, f);
        deepStrictEqual(judge(clean, run), [], JSON.stringify(f));
        ok(run.atFault, `the fault fell: ${JSON.stringify(f)}`);
      }
    });
  }

  it('finishes an act killed between its two commits at opening (phase 2)', () => {
    const run = reference(acts, { commit: 3, kind: 'killed', moment: 'before' });
    strictEqual(run.atFault!.length, 2);
    // Opening, then the step finished, its receipt naming the act's batch and the step's.
    deepStrictEqual(run.store[2]!.records.map((r) => r.kind), ['opening']);
    deepStrictEqual(run.store[3]!.records, [{ kind: 'receipt', token: 't-a1', generation: 1, answer: 'wrote', batches: [1, 2], reply: 'stop completed' }]);
  });

  it('knows a commit physically durable and unreported from one lost (S4)', () => {
    const present = reference(talk, { commit: 2, kind: 'killed', moment: 'in the store', present: true });
    const absent = reference(talk, { commit: 2, kind: 'killed', moment: 'in the store', present: false });
    strictEqual(present.atFault!.length, 2);
    strictEqual(absent.atFault!.length, 1);
    deepStrictEqual(judge(reference(talk), present), []);
    deepStrictEqual(judge(reference(talk), absent), []);
  });

  it('answers a failed write `engine-fault` to its sender alone, then takes the resend afresh (section 3)', () => {
    const run = reference(talk, { commit: 3, kind: 'write failed' });
    const b1 = run.trace.filter((s) => s.token === 't-b1').map((s) => `${s.to} ${s.what} ${s.what === 'status' ? s.content : ''}`);
    deepStrictEqual(b1, ['barbara status engine-fault', 'barbara reply ']);
    ok(!run.trace.some((s) => s.content === 'engine-fault' && s.to !== 'barbara'));
    strictEqual(run.store.flatMap((c) => c.records).filter((r) => r.kind === 'admission' && r.token === 't-b1').length, 1);
  });

  it('catches X1, a reply sent before its commit is durable, by R', () => {
    const f = { commit: 2, kind: 'killed', moment: 'before' } as const;
    ok(compare(reference(talk, f), reference(talk, f, 'X1')).includes('trace'));
    // R sends t-l1's reply once, after the commit made on its resend; X1 sent one for a commit the store never held.
    const replies = (r: ReturnType<typeof reference>) => r.trace.filter((s) => s.token === 't-l1' && s.what === 'reply').length;
    strictEqual(replies(reference(talk, f)), 1);
    strictEqual(replies(reference(talk, f, 'X1')), 2);
    deepStrictEqual(compare(reference(talk), reference(talk)), []);
  });

  it('catches X2, no receipt for an answer that writes nothing, by G2', () => {
    const broken = reference(acts, undefined, 'X2');
    ok(judge(reference(acts), broken).some((x) => x.startsWith('G2: s-r1 answered two ways')));
  });

  it('a judge that let a changed receipt through would be caught', () => {
    const clean = reference(talk);
    const f = { commit: 3, kind: 'killed', moment: 'reported' } as const;
    const run = reference(talk, f);
    const forged = { ...run, store: run.store.map((c) => ({ ...c, records: c.records.map((r) => (r.kind === 'receipt' && r.token === 't-b1' ? { ...r, reply: 'heard' } : r)) })) };
    ok(judge(clean, forged).some((x) => x.startsWith('G2: t-b1')));
    const misnamed = { ...run, store: run.store.map((c) => ({ ...c, records: c.records.map((r) => (r.kind === 'receipt' && r.token === 't-l3' ? { ...r, batches: [1] } : r)) })) };
    ok(judge(clean, misnamed).some((x) => x === "G4: t-l3's receipt doesn't name exactly its batches"));
    const twice = { ...run, store: [...run.store, run.store[2]!] };
    ok(judge(clean, twice).some((x) => x.startsWith('G4')));
    const torn = { ...run, afterPhase1: [...run.afterPhase1!, { n: 99, entries: [], records: [{ kind: 'opening', life: 3 } as const] }] };
    ok(judge(clean, torn).some((x) => x.startsWith('G1')));
  });
});
