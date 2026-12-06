// The steward's outbox oracle (steward-outbox-vectors.ts) against the reference of outbox-reference.ts, which
// recovers lawfully at every cut (copies retried late, a released number's run interrupted and run again), and
// against broken traces made from the reference's (X16, Sol's round 0 controls, and the rest).
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import { audit, check, schedules, ACK, RELEASE_AGAIN, UNKNOWN_OCCASION, INVALID_RELEASE, UNKNOWN_NOTICE, INVALID_ACK, SESSION, SESSION_FRESH, CORRECTION, type Outcome, type Schedule } from './steward-outbox-vectors.ts';
import { simulate, type RefItem } from './outbox-reference.ts';
import type { Event, Expected, Rec } from './request-trace.ts';

function reference(schedule: Schedule): Outcome {
  let acknowledged = false;
  let pendingCopies: string[] = [];
  const flush = (trace: Event[]) => {
    for (const session of pendingCopies) trace.push({ e: 'commit', records: [{ r: 'ledger', id: `copy:${session}`, kind: 'copy', refs: { session } }] });
    pendingCopies = [];
  };
  const reconnect = (trace: Event[]) => { flush(trace); if (!acknowledged) trace.push({ e: 'notice' }); };
  const items = schedule.items.map((x: Expected): RefItem => ({
    token: x.token, operation: x.operation, payload: x.payload,
    judge: () => {
      if (x.operation === 'acknowledgement' && x.reply.answer === 'operational') acknowledged = true;
      const owned = x.owned.map((kind): Rec => (kind === 'release-granted' || kind === 'notice-acknowledged'
        ? { r: 'ledger', id: `${kind}:${x.token}`, kind, token: x.token }
        // A correction's returns (Gerbott's bond) are later entries of its own batch (Part 1, section 10), so they
        // carry the batch's first entry, not the token (Part 8, section 5).
        : kind === 'bond' && x.operation === 'correction'
          ? { r: 'entry', id: `${kind}:${x.token}`, kind, batch: `correction:${x.token}` }
          : { r: 'entry', id: `${kind}:${x.token}`, kind, token: x.token }));
      return {
        owned, reply: x.reply,
        after: (receiptId) => { if (x.operation === 'session') pendingCopies.push(receiptId); return []; },
      };
    },
    deliverTo: x.deliverable ? ['narrator'] : [],
  }));
  const run = simulate('steward', items, schedule.faults, {
    beforeItem: (i, trace) => { if (i === 0) trace.push({ e: 'notice' }); else flush(trace); },
    onRestart: reconnect,
  });
  const { trace } = run;
  flush(trace);
  const grant = 'release-granted:stw-release-search-01';
  if (schedule.killAfterGrant) reconnect(trace);
  trace.push({ e: 'commit', records: [
    { r: 'ledger', id: 'run:search-cellar:3:life1', kind: 'run-started', refs: { grant } },
    { r: 'ledger', id: 'use:search-cellar:3', kind: 'release-used', refs: { grant, run: 'run:search-cellar:3:life1' } },
  ] });
  if (schedule.killAfterGrant) {
    reconnect(trace);
    trace.push({ e: 'commit', records: [{ r: 'ledger', id: 'run:search-cellar:3:life2', kind: 'run-started', refs: { grant } }] });
  }
  reconnect(trace);
  return run;
}

test('the reference meets every P8-L4 schedule', () => {
  for (const schedule of schedules) check(schedule, reference(schedule));
});

type Mutation = (o: Outcome) => Outcome | undefined;
const mapRecs = (o: Outcome, f: (r: Rec) => Rec | undefined): Outcome => ({
  ...o,
  trace: o.trace.map((e) => (e.e === 'commit' ? { ...e, records: e.records.map(f).filter((r): r is Rec => r !== undefined) } : e)).filter((e) => e.e !== 'commit' || e.records.length > 0),
});
const receiptId = (x: Expected) => `receipt:${x.token}`;
const at = (o: Outcome, p: (e: Event) => boolean) => o.trace.findIndex(p);
const holds = (e: Event, p: (r: Rec) => boolean) => e.e === 'commit' && e.records.some(p);

const mutations: readonly [string, Mutation][] = [
  // F3: identities, at an unchanged count.
  ['both copies naming the second session', (o) => mapRecs(o, (r) => (r.r === 'ledger' && r.kind === 'copy' ? { ...r, refs: { session: receiptId(SESSION_FRESH) } } : r))],
  ['a copy durable before its own session', (o) => {
    const c = at(o, (e) => holds(e, (r) => r.r === 'ledger' && r.kind === 'copy' && r.refs?.session === receiptId(SESSION_FRESH)));
    const s = at(o, (e) => holds(e, (r) => r.r === 'receipt' && r.token === SESSION_FRESH.token));
    const t = [...o.trace]; const [ev] = t.splice(c, 1); t.splice(s, 0, ev!);
    return { ...o, trace: t };
  }],
  ['the release used with no run started', (o) => mapRecs(o, (r) => (r.r === 'ledger' && r.kind === 'run-started' && r.id.endsWith('life1') ? undefined : r))],
  ['the release used in another commit than its run\'s start', (o) => {
    const c = at(o, (e) => holds(e, (r) => r.r === 'ledger' && r.kind === 'release-used'));
    const ev = o.trace[c] as Extract<Event, { e: 'commit' }>;
    return { ...o, trace: [...o.trace.slice(0, c), { e: 'commit', records: [ev.records[0]!] }, { e: 'commit', records: ev.records.slice(1) }, ...o.trace.slice(c + 1)] };
  }],
  ['the release used naming another grant', (o) => mapRecs(o, (r) => (r.r === 'ledger' && r.kind === 'release-used' ? { ...r, refs: { ...r.refs, grant: 'grant:elsewhere' } } : r))],
  ['the rerun using the release again', (o) => {
    const c = at(o, (e) => holds(e, (r) => r.r === 'ledger' && r.kind === 'run-started' && r.id.endsWith('life2')));
    if (c < 0) return undefined;
    const ev = o.trace[c] as Extract<Event, { e: 'commit' }>;
    const use: Rec = { r: 'ledger', id: 'use:search-cellar:3:again', kind: 'release-used', refs: { grant: 'release-granted:stw-release-search-01', run: 'run:search-cellar:3:life2' } };
    return { ...o, trace: o.trace.map((e, i) => (i === c ? { ...ev, records: [...ev.records, use] } : e)) };
  }],
  ['X16: the grant gone after the restart', (o) => mapRecs(o, (r) => (r.r === 'ledger' && r.kind === 'release-granted' ? undefined : r))],
  // F2 and the requests.
  ['the correction\'s commit durable after its reply and final', (o) => {
    const c = at(o, (e) => holds(e, (r) => r.r === 'receipt' && r.token === CORRECTION.token));
    const f = at(o, (e) => e.e === 'final' && e.token === CORRECTION.token);
    const t = [...o.trace]; const [ev] = t.splice(c, 1); t.splice(f, 0, ev!);
    return { ...o, trace: t };
  }],
  ['the second release granted', (o) => mapRecs(o, (r) => (r.r === 'receipt' && r.token === RELEASE_AGAIN.token ? { ...r, reply: { answer: 'operational', body: 'granted' } } : r))],
  ['the acknowledgement answered wrote', (o) => mapRecs(o, (r) => (r.r === 'receipt' && r.token === ACK.token ? { ...r, reply: { answer: 'wrote', body: 'acknowledged' } } : r))],
  ['the fresh session answered from the first one\'s receipt', (o) => mapRecs(o, (r) => ((r.r === 'admission' || r.r === 'receipt' || r.r === 'entry') && r.token === SESSION_FRESH.token ? undefined : r))],
  ['the notice sent after its acknowledgement is durable', (o) => ({ ...o, trace: [...o.trace, { e: 'notice' }] })],
  ['the refused release sent to the narrator', (o) => ({ ...o, trace: [...o.trace, { e: 'deliver', token: RELEASE_AGAIN.token, to: 'narrator' }] })],
];

for (const [name, mutate] of mutations) {
  test(`the oracle refuses a broken trace: ${name}`, () => {
    let tried = 0;
    for (const schedule of schedules) {
      const lawful = reference(schedule);
      const broken = mutate(lawful);
      if (!broken || JSON.stringify(broken) === JSON.stringify(lawful)) continue;
      tried++;
      ok(audit(schedule, broken).length > 0, `${schedule.name} passed with ${name}`);
    }
    ok(tried > 0, 'some schedule exercises it');
  });
}

// Every refusal has a following item, including the distinct target and shape
// refusals. In a lost-reply schedule the reference sends the refusal twice;
// mutations must catch an altered replay and a queue that advances too soon or stalls.
for (const refusal of [UNKNOWN_OCCASION,INVALID_RELEASE,RELEASE_AGAIN,UNKNOWN_NOTICE,INVALID_ACK]) {
  test('steward refusal queue and replay controls: '+refusal.token,()=>{
    const schedule=schedules.find(s=>s.faults.some(f=>f.fault==='reply-lost'&&s.items[f.item]?.token===refusal.token))!;
    const lawful=reference(schedule);
    check(schedule,lawful);
    const i=schedule.items.findIndex(x=>x.token===refusal.token);
    const next=schedule.items[i+1]!;
    const final=at(lawful,e=>e.e==='final'&&e.token===refusal.token);
    const sent=at(lawful,e=>e.e==='send'&&e.token===next.token);
    ok(final>=0&&sent>final);
    const replies=lawful.trace.flatMap((e,j)=>e.e==='reply'&&e.token===refusal.token?[j]:[]);
    ok(replies.length===2);
    const changed=lawful.trace.map((e,j)=>j===replies[1]&&e.e==='reply'&&e.reply.answer==='refused'
      ? {...e,reply:{...e.reply,refusals:e.reply.refusals.map(f=>({...f,fix:'changed on resend'}))}} :e);
    ok(audit(schedule,{...lawful,trace:changed}).some(x=>x.includes('not its own receipt')));
    const early=[...lawful.trace]; const [ev]=early.splice(sent,1);early.splice(final,0,ev!);
    ok(audit(schedule,{...lawful,trace:early}).some(x=>x.includes('sent before '+refusal.token+' was final')));
    const stalled=lawful.trace.filter(e=>!(e.e==='send'&&e.token===next.token));
    ok(audit(schedule,{...lawful,trace:stalled}).some(x=>x.includes(next.token+' never sent')));
  });
}

test('lawful recoveries pass: both copies retried after the second session, each naming its own', () => {
  const schedule = schedules[0]!;
  const lawful = reference(schedule);
  const copies = lawful.trace.filter((e) => e.e === 'commit' && e.records.some((r) => r.r === 'ledger' && r.kind === 'copy'));
  const rest = lawful.trace.filter((e) => !copies.includes(e));
  const s2 = rest.findIndex((e) => e.e === 'commit' && e.records.some((r) => r.r === 'receipt' && r.token === SESSION_FRESH.token));
  const late = { ...lawful, trace: [...rest.slice(0, s2 + 1), ...copies, ...rest.slice(s2 + 1)] };
  ok(copies.length === 2);
  check(schedule, late);
});
