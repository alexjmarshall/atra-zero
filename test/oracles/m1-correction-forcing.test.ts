// M1.24ol: P7-I13, P7-I12 at the actual typed correction request boundary.
// Part 7 §§5–7; Part 8 §5, B13/B20, §§37,39,42–43.
// A synthetic book/registry supplies the ports; the desk, correction handler,
// writer and store are real. This is not a packaged play build or full case.
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { BookEntry } from '../../src/core/audience.ts';
import { extractNarrowings } from '../../src/core/audience.ts';
import { correctionOperation, type CorrectionBook } from '../../src/core/corrections.ts';
import { playSecrets } from '../../src/core/genesis.ts';
import { LedgerFold } from '../../src/core/ledger-fold.ts';
import type { Answer, Sender } from '../../src/core/ports/transport.ts';
import { RequestDesk, RequestUnserved } from '../../src/core/requests.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';
import { IngressStore, checkFreshIngressRoles, checkAnsweredIngressRoles } from '../support/ingress-history.ts';
import { refusalPathCases } from './refusal-path-vectors.ts';
import { checkIngressOutbox, outboxSchedules, type IngressOutboxSpec } from './ingress-outbox-history.ts';
import { observeIngressOutbox, ingressOutboxControls } from '../support/ingress-outbox.ts';
import { checkIngressHistory } from './ingress-refusal-history.ts';
import { createHash } from 'node:crypto';
import { BookWriter, type WriteOrder } from '../../src/core/writer.ts';
import { checkRefusal, checkRejectedIngress, checkRequestInvalidRemedy, forcingMutations, type RefusalObservation, type RefusalObligation } from './refusal-invariants.ts';
import { checkMissingDeskReceipt } from './desk-receipt-control.ts';
import { canonical } from './written-ack-vectors.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const day = { day: '1495-09-16' };
const written = '2026-12-07T20:54:00Z';
const steward = { party: 'steward', campaign: 'p05' } as const;
const token = 'correction-forcing-00000001';
const freshToken = 'correction-forcing-00000002';
const basePayload = { concerns: [1], speaks_of: day, text: 'The forcing of the door was heard.' };
const cases = [
  { name: 'clarification', payload: { ...basePayload, does: 'clarify' }, paths: ['', '/speaks_of'] },
  { name: 'fault', payload: { ...basePayload, does: 'fault', remedy: 'stands' }, paths: ['', '/speaks_of'] },
  { name: 'narrowing', payload: { ...basePayload, does: 'narrow', narrows: { entry: 1, to: ['lienhart'] } }, paths: ['', '/speaks_of', '/narrows'] },
  { name: 'void amendment', payload: { ...basePayload, does: 'amend', voids: [{ record: 'bond-1', why: 'Entered twice.' }] }, paths: ['', '/speaks_of', '/voids/0'] },
] as const;

const forbiddenIngressValues = [null,false,0,'forcing',[],{},{draws:[{key:['z1','account'],number:0}]}] as const;

// Deliberately fixed, nonpublished secrets; play admission checks them. Fresh
// generation and forbidden genesis secrets are covered by M1.24oc's own tests.
const genesis = canonical({ seed: 'ab'.repeat(32), confessional_key: 'cd'.repeat(32) });

async function fixture() {
  const store = new IngressStore(genesis);
  const acquired = await store.prefix();
  const writer = await BookWriter.open({ store, schemas, secrets: playSecrets(genesis) });
  const fold = new LedgerFold(schemas);
  let held: BookEntry[] = [];
  const watched = { write: async (order: WriteOrder) => {
    const result = await writer.write(order);
    const [commit] = await store.commits(result.commit, result.commit);
    deepStrictEqual(fold.take(commit!), []);
    held.push(...commit!.entries.map(e => JSON.parse(e.text) as BookEntry));
    return result;
  } };
  const book: CorrectionBook = {
    entry: seq => held.find(e => e.seq === seq),
    hasRecord: id => id === 'bond-1',
    narrowings: () => extractNarrowings(held),
    scene: () => null,
    asAt: () => ({
      steward: { role: 'steward', player: 'alex', character: 'lienhart' },
      options: { narrowings: extractNarrowings(held), lookupEntry: (seq: number) => held.find(e => e.seq === seq) },
    }),
  };
  await watched.write({ written, entries: [{
    kind: 'shown', writer: 'narrator', class: 'patent',
    audience: { present: [{ who: 'lienhart' }, { who: 'barbara' }] },
    fiction: day, scene: null, payload: { text: 'A sack.' },
  }] });
  const desk = new RequestDesk({ writer: watched, generation: () => 1,
    operations: new Map([['correction', correctionOperation({ schemas, book, written: () => written })]]) });
  const snapshot = async () => {
    const head = await store.head();
    // Commit number is ledger position, not fiction; retain it in commits.
    return structuredClone({ commits: await store.commits(1, head.commit),
      state: { seq: head.seq, writerChain: writer.head.chain, held, narrowings: [...book.narrowings()], scene: book.scene() } });
  };
  return { desk, snapshot, store, acquired };
}

function send(payload: unknown, sender: Sender = steward, t = token) {
  return { sender, generation: 1, operation: 'correction', token: t, payload: canonical(payload) };
}

function body(answer: Answer) {
  if (answer.kind !== 'reply') throw new Error('expected reply, got ' + answer.kind);
  const decoded = JSON.parse(answer.body);
  strictEqual(answer.body, canonical(decoded), 'canonical wire bytes');
  return decoded;
}

// The expected paths are literal fixture obligations, not validator output.
// Prove that the mutation generator visits exactly these object locations and
// changes nothing else, before letting any mutated payload near the engine.
function variants(c: typeof cases[number]) {
  const generated = forcingMutations(c.payload);
  strictEqual(generated.length, c.paths.length);
  return generated.map((payload, i) => {
    const path = c.paths[i]!;
    const repaired = structuredClone(payload) as Record<string, unknown>;
    let target = repaired;
    for (const part of path.split('/').slice(1)) target = target[part] as Record<string, unknown>;
    deepStrictEqual(target.forcing, { draws: [{ key: ['z1', 'account'], number: 0 }] });
    delete target.forcing;
    deepStrictEqual(repaired, c.payload);
    return { path: path + '/forcing', payload };
  });
}

async function observe(payload: unknown, path: string | readonly string[], code = 'request-invalid', roles = false) {
  const { desk, snapshot, store, acquired } = await fixture();
  const req = send(payload);
  if (roles) await checkFreshIngressRoles(desk, req, snapshot);
  const before = await snapshot();
  const beforePrefix = await store.prefix();
  const answer = await desk.request(req);
  const after = await snapshot(), replyPrefix = await store.prefix();
  const replay = await desk.request(req);
  const afterReplay = await snapshot(), resendPrefix = await store.prefix();
  const decoded = body(answer);
  // The prose remedy is not fixed in Part 8. Code, pointer, cardinality and
  // every other field are independently constrained; preserve the actual
  // nonempty remedy byte-for-byte in the receipt and on replay.
  const paths = typeof path === 'string' ? [path] : path;
  const refused = paths.map((path, index) => {
    const remedy: unknown = decoded?.refused?.[index]?.stands_if;
    if (code === 'request-invalid') checkRequestInvalidRemedy(remedy);
    ok(typeof remedy === 'string' && remedy.length > 0, `missing remedy at ${path}`);
    return { code, path, stands_if: remedy };
  });
  const obligation: RefusalObligation = { token, generation: 1, sender: steward,
    operation: 'correction', payload, reply: { refused } };
  const observation: RefusalObservation = { before, after, reply: decoded, afterReplay, replay: body(replay) };
  checkRefusal(observation, obligation);
  checkRejectedIngress({ admitted: decoded.answer !== 'refused', before: before.state, after: after.state });
  deepStrictEqual(replay, answer);
  deepStrictEqual(await desk.status({ sender: steward, generation: 1, token }), answer);
  deepStrictEqual(await snapshot(), afterReplay);
  const statusPrefix = await store.prefix();
  deepStrictEqual(await desk.request(send(cases[0].payload)), {kind:'status',status:'token-mismatch'});
  const mismatchPrefix = await store.prefix();
  if (roles) await checkAnsweredIngressRoles(desk, req, snapshot);
  const history=structuredClone({acquired,physical:store.physical,points:[
    {label:'before',prefix:beforePrefix},{label:'reply',prefix:replyPrefix},{label:'resend',prefix:resendPrefix},
    {label:'status',prefix:statusPrefix},{label:'token-mismatch',prefix:mismatchPrefix},
  ]});
  checkIngressHistory(history,'correction',genesis,obligation);
  return { observation, obligation, desk, snapshot, history };
}

for (const c of cases) {
  test('P7-I13 typed correction: ' + c.name + ' rejects forcing at each object depth', async () => {
    // Standalone valid counterpart, including the word "forcing" in prose.
    const good = await fixture();
    const answer = await good.desk.request(send(c.payload));
    deepStrictEqual(body(answer), { token, generation: 1, answer: 'wrote', batches: [2] });
    const original = await good.snapshot();
    strictEqual(original.commits.length, 2);
    deepStrictEqual(JSON.parse(original.commits[1]!.entries[0]!.text).payload, c.payload);
    for (const { payload, path } of variants(c)) for(const value of forbiddenIngressValues) {
      const mutant=structuredClone(payload) as Record<string,unknown>;
      let target=mutant;
      for(const part of path.split('/').slice(1,-1))target=target[part] as Record<string,unknown>;
      target.forcing=value;
      const { desk, snapshot } = await observe(mutant, path);
      // Removing the forbidden member requires a fresh token, not a modified
      // retry. The original correction still stands after the refusal.
      const fixed = await desk.request(send(c.payload, steward, freshToken));
      deepStrictEqual(body(fixed), { token: freshToken, generation: 1, answer: 'wrote', batches: [2] });
      const final = await snapshot();
      strictEqual(final.commits.length, 3);
      deepStrictEqual(JSON.parse(final.commits[2]!.entries[0]!.text).payload, c.payload);
    }
  });
}

test('P7-I13 correction: a foreign role cannot use even a forced payload', async () => {
  for (const sender of [
    { party: 'relay', campaign: 'p05', player: 'alex' },
    { party: 'narrator', campaign: 'p05' },
    { party: 'preparer', campaign: 'p05' },
  ] as const) {
    const { desk, snapshot } = await fixture();
    const before = await snapshot();
    for (const payload of [cases[0].payload, variants(cases[0])[0]!.payload]) {
      await rejects(desk.request(send(payload, sender)), RequestUnserved);
      deepStrictEqual(await snapshot(), before);
    }
    deepStrictEqual(body(await desk.request(send(cases[0].payload))),
      { token, generation: 1, answer: 'wrote', batches: [2] });
  }
});

test('P7-I12/I13 correction: oracle fails on broken actual observations', async () => {
  const { payload, path } = variants(cases[2])[2]!;
  const { observation: o, obligation: e } = await observe(payload, path);
  throws(() => checkRefusal({ ...o, after: { ...o.after, state: { changed: true } } }, e), /refusal changes world or occasion state/);
  throws(() => checkRefusal({ ...o, reply: { answer: 'wrote' } }, e), /wrong refusal answer/);
  throws(() => checkRefusal({ ...o, afterReplay: { ...o.afterReplay, commits: o.before.commits } }, e), /same token writes or changes state again/);
  throws(() => checkRefusal(o, { ...e, payload: cases[2].payload }), /wrong admitted payload/);
  throws(() => checkRejectedIngress({ admitted: true, before: o.before.state, after: o.after.state }), /play admitted conformance input/);
  throws(() => checkRejectedIngress({ admitted: false, before: o.before.state, after: { changed: true } }), /rejected play ingress changed state/);
});


/** M1.24om WIP: Part 7 §5 and P7-I13 forbid a forcing field at any
 * depth. Part 8 §5 requires a closed correction payload, with the exact
 * request-invalid member path and ledger-only refusal. This span tests the
 * open nested fiction-time.until object, not a claim that forcing is used
 * to change any draw. Keep the lawful span and ordinary prose distinct. */
test('P7-I13 correction: a span cannot carry forcing inside its until', async () => {
  const lawful = { ...basePayload, does: 'clarify',
    speaks_of: { day: '1495-09-15', until: { day: '1495-09-16', minute: 60 } } };
  const good = await fixture();
  const valid = await good.desk.request(send(lawful));
  deepStrictEqual(body(valid), { token, generation: 1, answer: 'wrote', batches: [2] });
  const goodAfter = await good.snapshot();
  const writtenEntry = JSON.parse(goodAfter.commits[1]!.entries[0]!.text);
  deepStrictEqual(writtenEntry.fiction, lawful.speaks_of);
  deepStrictEqual(writtenEntry.payload, lawful);

  const forcing = { draws: [{ key: ['z1', 'account'], number: 0 }] };
  const payload = { ...lawful, speaks_of: { ...lawful.speaks_of,
    until: { ...lawful.speaks_of.until, forcing } } };
  const { desk, snapshot } = await fixture();
  const req = send(payload);
  const before = await snapshot();
  const first = await desk.request(req);
  const after = await snapshot();
  const replay = await desk.request(req);
  const status = await desk.status({ sender: steward, generation: 1, token });
  const afterReplay = await snapshot();
  const reply = body(first);
  // Diagnostics from the actual desk: if it admits, report whether the
  // prohibited value reached a durable entry and the same token's reply.
  const entries = after.commits.slice(before.commits.length).flatMap(c => c.entries.map(e => JSON.parse(e.text)));
  strictEqual(reply.answer, 'refused', 'P7-I13: ' + JSON.stringify({
    reply, replay: body(replay), status: body(status),
    written: entries.map(e => ({ kind: e.kind, fiction: e.fiction, payload: e.payload })),
    newCommits: after.commits.length - before.commits.length,
    replayCommits: afterReplay.commits.length - after.commits.length,
  }));
  const remedy: unknown = reply?.refused?.[0]?.stands_if;
  ok(typeof remedy === 'string' && remedy.length > 0);
  const obligation: RefusalObligation = { token, generation: 1, sender: steward, operation: 'correction',
    payload, reply: { refused: [{ code: 'request-invalid', path: '/speaks_of/until/forcing', stands_if: remedy }] } };
  checkRefusal({ before, after, reply, afterReplay, replay: body(replay) }, obligation);
  checkRejectedIngress({ admitted: reply.answer !== 'refused', before: before.state, after: after.state });
  deepStrictEqual(status, first);
  deepStrictEqual(body(await desk.request(send(lawful, steward, freshToken))),
    { token: freshToken, generation: 1, answer: 'wrote', batches: [2] });
});

/** M1.AMZo: the span-end object declares day and optional minute only.
 * Multiple invalid paths are independent, sorted by the adopted Part 8 §38/43
 * pointer rule, and the first refused check is settled in a single B20. */
test('M1.AMZo actual correction: lawful span ends and simultaneous member faults', async () => {
  const start = { day: '1495-09-15', minute: 700 };
  const ends = [{ day: '1495-09-16' }, { day: '1495-09-16', minute: 60 }];
  for (const until of ends) {
    const lawful = { ...basePayload, does: 'clarify', speaks_of: { ...start, until } };
    const good = await fixture();
    deepStrictEqual(body(await good.desk.request(send(lawful))), { token, generation: 1, answer: 'wrote', batches: [2] });
    const g = await good.snapshot();
    const entry = JSON.parse(g.commits[1]!.entries[0]!.text);
    deepStrictEqual(entry.fiction, lawful.speaks_of);
    deepStrictEqual(entry.payload, lawful);
    const forcing = { draws: [{ key: ['z1', 'account'], number: 0 }] };
    const faults: { payload: unknown; paths: string[] }[] = [
      { payload: { ...lawful, speaks_of: { ...start, until: { ...until, note: 'at vespers' } } }, paths: ['/speaks_of/until/note'] },
      { payload: { ...lawful, forcing, speaks_of: { ...start, forcing, until: { ...until, forcing, note: 'at vespers' } } },
        paths: ['/forcing', '/speaks_of/forcing', '/speaks_of/until/forcing', '/speaks_of/until/note'] },
      { payload: { ...lawful, speaks_of: { ...start, until: { day: until.day, minute: 1440, note: 'at vespers' } } },
        paths: ['/speaks_of/until/minute', '/speaks_of/until/note'] },
      { payload: { ...lawful, speaks_of: { ...start, until: { minute: 60 } } }, paths: ['/speaks_of/until/day'] },
    ];
    for (const { payload, paths } of faults) {
      const { desk, snapshot } = await fixture();
      const req = send(payload);
      const before = await snapshot();
      const first = await desk.request(req);
      const after = await snapshot();
      const replay = await desk.request(req);
      const status = await desk.status({ sender: steward, generation: 1, token });
      const afterReplay = await snapshot();
      const reply = body(first);
      strictEqual(reply.answer, 'refused');
      strictEqual(reply.refused.length, paths.length);
      const refused = paths.map((path, i) => {
        const remedy: unknown = reply.refused[i]?.stands_if;
        ok(typeof remedy === 'string' && remedy.length > 0);
        return { code: 'request-invalid', path, stands_if: remedy };
      });
      checkRefusal({ before, after, reply, afterReplay, replay: body(replay) },
        { token, generation: 1, sender: steward, operation: 'correction', payload, reply: { refused } });
      checkRejectedIngress({ admitted: reply.answer !== 'refused', before: before.state, after: after.state });
      deepStrictEqual(replay, first);
      deepStrictEqual(status, first);
      deepStrictEqual(body(await desk.request(send(lawful, steward, freshToken))),
        { token: freshToken, generation: 1, answer: 'wrote', batches: [2] });
      const final = await snapshot();
      strictEqual(final.commits.length, 3);
      const repaired = JSON.parse(final.commits[2]!.entries[0]!.text);
      deepStrictEqual(repaired.fiction, lawful.speaks_of);
      deepStrictEqual(repaired.payload, lawful);
    }
  }
});

// Part 2 §9's fact discriminators and the positive fields needed for each.
// The fixture establishes schema shape only. M1 cannot execute an enter fact.
const facts = [
  { shape: 'a dealing', fields: { sides: [
    { who: 'gerbott', owes_later: { deed: 'Pay the debt.', by: { day: '1495-09-17' } } },
    { who: 'lienhart' },
  ] } },
  { shape: 'drink taken', fields: { who: 'lienhart', how: 'drinks' } },
  { shape: 'a restorative', fields: { who: 'lienhart', which: 'aqua vitae' } },
  { shape: 'a bond', fields: { bearer: 'gerbott', to: ['lienhart'], rung: 'word' } },
  { shape: 'on a bond', fields: { bond: 1, act: 'released' } },
  { shape: 'a wrong', fields: { by: 'gerbott', to: 'lienhart', what: 'a word' } },
  { shape: 'an answer', fields: { by: 'gerbott', wrong: 1, how: 'taken back' } },
  { shape: 'a custom broken', fields: { by: 'gerbott', place: 'the-steltz', custom: 'No iron at the spring.' } },
  { shape: 'a breach of an ordinance', fields: { by: 'gerbott', ordinance: 'Flesh in Lent.' } },
  { shape: 'a public act', fields: { who: 'gerbott', with: 'lienhart', act: 'shared a cup' } },
  { shape: 'a change in a person', fields: { person: 'gerbott', change: 'gone' } },
  { shape: 'care given', fields: { giver: 'gerbott', patient: 'lienhart' } },
  { shape: 'word sent', fields: { by: 'gerbott', to: 'lienhart', as: 'a tale' } },
  { shape: 'a ruling made once', fields: { of: 'a price for a kind', kind: 'a good lute',
    price: { amount: 4, coin: 'gulden' }, likened_to: ['a fiddle'] } },
] as const;

const amend = { ...basePayload, does: 'amend' };
const voids = [{ record: 'bond-1', why: 'Entered twice.' }];

test('M1.24om correction: every enter shape rejects forcing at the fact and fields', async () => {
  for (const { shape, fields } of facts) {
    const fact = { shape, fields, cites: [1] };
    await observe({ ...amend, writes: [fact] }, '/writes/0', 'not-built');
    await observe({ ...amend, writes: [{ ...fact, forcing: false, fields: { ...fields, forcing: null } }] },
      ['/writes/0/fields/forcing', '/writes/0/forcing']);
  }
});

test('M1.24om correction: nested fact faults precede the not-built boundary in pointer order', async () => {
  const dealing = facts[0];
  const [debtor, creditor] = dealing.fields.sides;
  const fact = { ...dealing, cites: [1] };
  const writes = Array.from({ length: 11 }, () => fact);
  await observe({ ...amend, writes, voids }, '/writes/0', 'not-built');
  const values = [null, false, 0, 'forcing', [], {}, { draws: [{ key: ['z1', 'account'], number: 0 }] }];
  for (const forcing of values) {
    const nested = {
      ...fact,
      fields: { sides: [
        { ...debtor, forcing, owes_later: { ...debtor.owes_later, forcing, by: { ...debtor.owes_later.by, forcing } } },
        creditor,
      ] },
    };
    const { desk, snapshot } = await observe({ ...amend, forcing, voids, writes: writes.map((item, index) => {
      if (index === 2) return nested;
      if (index === 10) return { ...item, forcing };
      return item;
    }) }, [
      '/forcing',
      '/writes/2/fields/sides/0/forcing',
      // `by` is a value union. The whole value is invalid under Part 8 §43.
      '/writes/2/fields/sides/0/owes_later/by',
      '/writes/2/fields/sides/0/owes_later/forcing',
      '/writes/10/forcing',
    ]);
    const fixed = { ...amend, voids };
    deepStrictEqual(body(await desk.request(send(fixed, steward, freshToken))),
      { token: freshToken, generation: 1, answer: 'wrote', batches: [2] });
    const repaired = await snapshot();
    strictEqual(repaired.commits.length, 3);
    deepStrictEqual(JSON.parse(repaired.commits[2]!.entries[0]!.text).payload, fixed);
  }
});

test('M1.24om correction: no other sender can admit a typed amendment', async () => {
  const fact = { ...facts[0], cites: [1] };
  for (const sender of [
    { party: 'relay', campaign: 'p05', player: 'alex' },
    { party: 'narrator', campaign: 'p05' },
    { party: 'author', campaign: 'p05' },
    { party: 'preparer', campaign: 'p05' },
  ] as const) {
    const { desk, snapshot } = await fixture();
    const before = await snapshot();
    for (const write of [fact, { ...fact, fields: { ...fact.fields, forcing: null } }]) {
      await rejects(desk.request(send({ ...amend, writes: [write] }, sender)), RequestUnserved);
      deepStrictEqual(await snapshot(), before);
    }
    deepStrictEqual(await desk.status({ sender: steward, generation: 1, token }), { kind: 'token', state: 'unknown' });
  }
});

test('M1.24oz correction: conformance metadata and published secrets refused at each object', async () => {
  const metadata = [['conformance',true],['seed','000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'],
    ['confessional_key','202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f']] as const;
  for(const c of cases)for(const pointer of c.paths)for(const [key,value] of metadata){
    const payload=structuredClone(c.payload) as Record<string,unknown>;
    let target=payload;
    for(const part of pointer.split('/').slice(1))target=target[part] as Record<string,unknown>;
    target[key]=value;
    const {desk,snapshot}=await observe(payload,pointer+'/'+key);
    deepStrictEqual(body(await desk.request(send(c.payload,steward,freshToken))),
      {token:freshToken,generation:1,answer:'wrote',batches:[2]});
    strictEqual((await snapshot()).commits.length,3);
  }
});

test('M1.24oz physical ingress gate rejects missing, rewritten and premature observations from an actual refusal',async()=>{
  const {payload,path}=variants(cases[0])[0]!;
  const {history,obligation}=await observe(payload,path);
  const check=(h:typeof history)=>checkIngressHistory(h,'correction',genesis,obligation);
  throws(()=>check({...history,physical:history.physical.slice(0,-1)}),/P8-I1: ingress physical write census/);
  throws(()=>check({...history,points:history.points.filter(p=>p.label!=='status')}),/P8-I4: ingress reply boundary census/);
  const alterPoint=(label:string,prefix:typeof history.acquired)=>({...history,points:history.points.map(p=>p.label===label?{label,prefix}:p)});
  throws(()=>check(alterPoint('reply',history.points[0]!.prefix)),/P8-I4: ingress reply or replay changes exact refusal history/);
  const last=history.physical.at(-1)!;
  const badRow={...last,commits:last.commits.map(c=>c.commit===2?{...c,row:{text:'{}'}}:c)};
  throws(()=>check({...history,physical:[history.physical[0]!,badRow]}),/P7-I1: ingress physical row differs/);
  const sha=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
  // Rebuild all row hashes, so the bad receipt cannot be rejected merely for
  // a bad digest or row. The source of truth is the independently scripted B20.
  const badRecord={...last,commits:last.commits.map(c=>{
    if(c.commit!==2)return c;
    const records=c.records.map(r=>{const v=JSON.parse(r.text);return v.kind==='receipt'?{text:canonical({...v,as_of:0})}:r;});
    return {...c,records,row:{text:canonical({commit:2,entries:[],records:records.map(r=>sha(r.text))})}};
  })};
  throws(()=>check({...history,physical:[history.physical[0]!,badRecord]}),/P8-I5: receipt-as-of/);
  const wrongReply={...last,commits:last.commits.map(c=>{
    if(c.commit!==2)return c;
    const records=c.records.map(r=>{const v=JSON.parse(r.text);return v.kind==='receipt'?{text:canonical({...v,reply:{refused:[{code:'request-invalid',path:'/other',stands_if:'repair and submit as a new item'}]}})}:r;});
    return {...c,records,row:{text:canonical({commit:2,entries:[],records:records.map(r=>sha(r.text))})}};
  })};
  throws(()=>check({...history,physical:[history.physical[0]!,wrongReply]}),/P8-I1: ingress physical prefix differs from exact refusal history/);
});

// Full independent M1.AMYo invalid correction vector census through the
// actual desk, exact B20, replay, credential isolation and a new valid item.
for (const v of refusalPathCases.filter(c => c.operation === 'correction' && c.paths.length > 0)) {
  test('M1.24ozn correction schema-vector ingress: ' + v.id, async () => {
    const { desk, snapshot } = await observe(v.payload, v.paths, 'request-invalid', true);
    deepStrictEqual(body(await desk.request(send(cases[0].payload, steward, freshToken))),
      { token: freshToken, generation: 1, answer: 'wrote', batches: [2] });
    const final = await snapshot();
    strictEqual(final.commits.length, 3);
    deepStrictEqual(JSON.parse(final.commits[2]!.entries[0]!.text).payload, cases[0].payload);
  });
}

const correctionOutbox: IngressOutboxSpec={
  operation:'correction',sender:steward,bad:{},paths:['/concerns','/does','/speaks_of','/text'],
  good:cases[0].payload,seed:{commit:1,seq:1},goodReply:{answer:'wrote',batches:[2]},goodOwned:[2],
  goodEntry:{kind:'correction',writer:'steward',payload:cases[0].payload},
};
for(const p of outboxSchedules)test('M1.24ozn actual correction outbox: '+p.id,async()=>{
  const o=await observeIngressOutbox(await fixture(),schemas,correctionOutbox,p);
  checkIngressOutbox(correctionOutbox,p,o);
  if(p.id==='request, reply and status lost in succession')ingressOutboxControls(correctionOutbox,p,o);
});

test('P8-I5 S2: incomplete B13 clarification fails at its own physical prefix',async()=>{
  const f=await fixture();
  strictEqual(body(await f.desk.request(send(cases[0]!.payload))).answer,'wrote');
  checkMissingDeskReceipt(await f.store.prefix());
});
