// The requests oracle (requests-vectors.ts) against a small reference of section 5's claims, admissions and
// receipts, and against broken traces made from the reference's (X2, Sol's round 0 controls, and the rest). The
// reference only models what section 5 asks; M1.10 binds the writer to the same `check()`.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import { audit, cases, check, type Case, type Step } from './requests-vectors.ts';
import type { Answer, Event, Rec, Sender } from './request-trace.ts';

type Send = Extract<Step, { do: 'send' }>;
type Commit = Extract<Event, { e: 'commit' }>;

function reference(c: Case): { trace: Event[] } {
  const trace: Event[] = [];
  const answers = new Map(c.requests.map((x) => [x.token, x.reply]));
  let claims = new Map<string, { sender: Sender; op: string; words: string }>();
  const admitted = new Map<string, { sender: Sender; op: string; words: string }>();
  const receipts = new Map<string, Answer>();
  const waiters = new Map<string, Send[]>();
  const lost = new Set<string>();
  const openWaits: string[] = [];
  let held: Send | undefined;
  let found = false;

  const commit = (records: Rec[]) => trace.push({ e: 'commit', records });
  const reply = (to: Sender, token: string, r: Answer) => trace.push({ e: 'reply', to, token, receiptId: `receipt:${token}`, reply: r, ...(lost.delete(token) ? { lost: true } : {}) });
  const admission = (s: Send): Rec => ({ r: 'admission', token: s.token, sender: s.sender, operation: s.op, payload: s.words });
  const receipt = (token: string, r: Answer, names: string[]): Rec => { receipts.set(token, r); return { r: 'receipt', id: `receipt:${token}`, token, reply: r, names }; };
  const answerAll = (s: { sender: Sender; token: string }, r: Answer) => {
    for (const w of [s, ...(waiters.get(s.token) ?? [])]) reply(w.sender, s.token, r);
    waiters.delete(s.token);
  };

  const run = (s: Send) => {
    admitted.set(s.token, { sender: s.sender, op: s.op, words: s.words });
    const r = answers.get(s.token)!;
    switch (s.op) {
      case 'glance':
        commit([admission(s), { r: 'ledger', id: `wait:${s.token}`, kind: 'wait', token: s.token }, { r: 'entry', id: `waiting-step:${s.token}`, kind: 'waiting-step', token: s.token }]);
        openWaits.push(s.token);
        return;
      case 'ask':
        if (!found) { commit([admission(s), { r: 'ledger', id: `wait:${s.token}`, kind: 'wait', token: s.token }]); openWaits.push(s.token); return; }
        commit([admission(s), receipt(s.token, r, ['finding:exam'])]);
        break;
      case 'choose':
        if (r.answer === 'wrote') commit([admission(s), { r: 'ledger', id: `draw:${s.token}`, kind: 'draw', token: s.token }, { r: 'entry', id: `choice:${s.token}`, kind: 'choice', token: s.token }, receipt(s.token, r, [`choice:${s.token}`])]);
        else commit([admission(s), receipt(s.token, r, ['choice:tok-choose-door-0001'])]);
        break;
      case 'next':
        commit([admission(s), { r: 'entry', id: `run:${s.token}`, kind: 'run', token: s.token }]);
        return; // its later stages, below
      default:
        commit([admission(s), ...(s.op === 'message' ? [{ r: 'entry', id: `said:${s.token}`, kind: 'said', token: s.token } as Rec] : []), receipt(s.token, r, s.op === 'message' ? [`said:${s.token}`] : [])]);
    }
    answerAll(s, r);
  };
  const finishNext = (s: Send) => {
    const r = answers.get(s.token)!;
    // Each stage is its own batch and a commit keeps one batch (Part 8, section 18, S2): the turn, then the end with
    // the receipt (section 9, a next that wrote answered in one commit with its end).
    commit([{ r: 'entry', id: `turn:${s.token}`, kind: 'turn', token: s.token }]);
    commit([{ r: 'entry', id: `end:${s.token}`, kind: 'end', token: s.token },
      receipt(s.token, r, [`run:${s.token}`, `turn:${s.token}`, `end:${s.token}`])]);
    answerAll(s, r);
  };

  const take = (s: Send) => {
    trace.push({ e: 'send', from: s.sender, token: s.token, operation: s.op, payload: s.words });
    const claim = claims.get(s.token) ?? admitted.get(s.token);
    if (claim) {
      if (claim.sender !== s.sender) return trace.push({ e: 'status', to: s.sender, token: s.token, status: 'token-foreign', body: '' });
      if (claim.op !== s.op || claim.words !== s.words) return trace.push({ e: 'status', to: s.sender, token: s.token, status: 'token-mismatch', body: '' });
      const r = receipts.get(s.token);
      if (r) return reply(s.sender, s.token, r);
      waiters.set(s.token, [...(waiters.get(s.token) ?? []), s]);
      return;
    }
    claims.set(s.token, { sender: s.sender, op: s.op, words: s.words });
    if (s.hold) { held = s; return; }
    run(s);
  };

  for (const s of c.steps) {
    switch (s.do) {
      case 'send': take(s); break;
      case 'lose': lost.add(s.token); break;
      case 'timer':
      case 'finding': {
        const settled = s.do === 'timer' ? 'waiting' : 'found';
        const records: Rec[] = s.do === 'finding' ? [{ r: 'ledger', id: 'finding:exam', kind: 'finding' }] : [];
        const due = openWaits.splice(0);
        for (const token of due) records.push({ r: 'ledger', id: `settled:${token}`, kind: 'settled', token }, receipt(token, answers.get(token)!, [`waiting-step:${token}`]));
        if (records.length > 0) commit(records);
        for (const token of due) answerAll({ sender: admitted.get(token)!.sender, token }, answers.get(token)!);
        if (s.do === 'finding') found = true;
        void settled;
        break;
      }
      case 'scene': break;
      case 'release': if (held) { const h = held; held = undefined; run(h); } break;
      case 'restart': claims = new Map(); waiters.clear(); lost.clear(); break;
      case 'fail-stage':
        if (held) {
          const h = held; held = undefined;
          run(h); // the head, with its admission
          claims = new Map(); waiters.clear(); // the fault: memory gone, nothing sent to the caller
          finishNext(h); // opening finishes it from its admission; the reply is lost with the old connection
          const last = trace[trace.length - 1];
          if (last?.e === 'reply') trace[trace.length - 1] = { ...last, lost: true };
        }
        break;
    }
  }
  return { trace };
}

test('the reference meets every P8-L11 case', () => {
  for (const c of cases) check(c, reference(c));
});

type Mutation = (t: Event[]) => Event[] | undefined;
const mapRecs = (t: Event[], f: (r: Rec) => Rec | undefined): Event[] =>
  t.map((e) => (e.e === 'commit' ? { ...e, records: e.records.map(f).filter((r): r is Rec => r !== undefined) } : e)).filter((e) => e.e !== 'commit' || e.records.length > 0);

const mutations: readonly [string, Mutation][] = [
  // Sol's round 0 controls (F1), the replies unchanged.
  ['no commits at all', (t) => t.filter((e) => e.e !== 'commit')],
  ['a receipt for a foreign token in place of its own', (t) => mapRecs(t, (r) => (r.r === 'receipt' ? { ...r, token: 'foreign-token', reply: { answer: 'refused', refusals: [] } } : r))],
  ['the next\'s end missing', (t) => mapRecs(t, (r) => (r.r === 'entry' && r.kind === 'end' ? undefined : r))],
  ['the next\'s end in another commit than its receipt', (t) => {
    const i = t.findIndex((e) => e.e === 'commit' && e.records.some((r) => r.r === 'entry' && r.kind === 'end'));
    if (i < 0) return undefined;
    const ev = t[i] as Commit;
    return [...t.slice(0, i), { e: 'commit', records: ev.records.filter((r) => r.r !== 'receipt') }, { e: 'commit', records: ev.records.filter((r) => r.r === 'receipt') }, ...t.slice(i + 1)];
  }],
  ['a reply sent before its receipt is durable (a lost one included)', (t) => {
    const r = t.findIndex((e) => e.e === 'reply');
    const c = t.findIndex((e) => e.e === 'commit' && e.records.some((x) => x.r === 'receipt' && x.token === (t[r] as { token: string }).token));
    if (r < 0 || c < 0) return undefined;
    const out = [...t]; const [ev] = out.splice(r, 1); out.splice(c, 0, ev!);
    return out;
  }],
  ['a refusal list cut to its first refusal', (t) => mapRecs(t, (r) => (r.r === 'receipt' && r.reply.answer === 'refused' ? { ...r, reply: { answer: 'refused', refusals: r.reply.refusals.slice(0, 1) } } : r))],
  ['Barbara\'s same token admitted after the restart', (t) => {
    const i = t.findIndex((e) => e.e === 'status' && e.status === 'token-foreign');
    if (i < 0) return undefined;
    return [...t, { e: 'commit', records: [{ r: 'admission', token: 'tok-said-greeting-01', sender: 'barbara', operation: 'message', payload: '{"character":"hans","text":"I greet the clerk."}' }] }];
  }],
  ['the other operation with the same words admitted', (t) => {
    if (!t.some((e) => e.e === 'status' && e.status === 'token-mismatch')) return undefined;
    return mapRecs(t, (r) => (r.r === 'admission' && r.token === 'tok-said-greeting-01' ? { ...r, operation: 'ask' } : r));
  }],
  ['a status naming the owner\'s request', (t) => t.map((e) => (e.e === 'status' ? { ...e, body: 'I greet the clerk.' } : e))],
  ['the early resend given a second worker', (t) => {
    const i = t.findIndex((e) => e.e === 'commit' && e.records.some((r) => r.r === 'admission' && r.token === 'tok-said-greeting-01'));
    return i < 0 ? undefined : [...t.slice(0, i + 1), t[i]!, ...t.slice(i + 1)];
  }],
  // X2: a resend answered from the occasion or scene as they now stand.
  ['X2: the glance\'s resend answered found', (t) => {
    const last = t.map((e, i) => (e.e === 'reply' && e.token === 'tok-glance-exam-0001' && !e.lost ? i : -1)).filter((i) => i >= 0).pop();
    return last === undefined ? undefined : t.map((e, i) => (i === last && e.e === 'reply' ? { ...e, reply: { answer: 'found', body: 'finding' } } : e));
  }],
  ['X2: the choose\'s resend drawn again in the changed scene', (t) => t.map((e) => (e.e === 'reply' && e.token === 'tok-choose-door-0002' && !e.lost ? { ...e, reply: { answer: 'replayed', body: 'choice:right-door' } } : e))],
  ['a failed next shown to its caller as engine-fault', (t) => {
    const i = t.findIndex((e) => e.e === 'reply' && e.token === 'tok-next-turn-000001' && e.lost);
    return i < 0 ? undefined : [...t.slice(0, i), { e: 'status', to: 'lienhart', token: 'tok-next-turn-000001', status: 'engine-fault', body: '' }, ...t.slice(i)];
  }],
];

for (const [name, mutate] of mutations) {
  test(`the oracle refuses a broken trace: ${name}`, () => {
    let tried = 0;
    for (const c of cases) {
      const lawful = reference(c).trace;
      const broken = mutate(lawful);
      if (!broken || JSON.stringify(broken) === JSON.stringify(lawful)) continue;
      tried++;
      ok(audit(c, { trace: broken }).length > 0, `${c.name} passed with ${name}`);
    }
    ok(tried > 0, 'some case exercises it');
  });
}
