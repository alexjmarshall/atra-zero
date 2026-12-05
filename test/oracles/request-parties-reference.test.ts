// R, part 4 (M1.23od): the parties' outboxes, messages lost each way, parties killed at each of their boundaries,
// independent senders' orders and a second fault in recovery, on made-up schedules, judged by G. Expected values are
// worked from Part 8, sections 5 and 6, by hand.
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert/strict';
import {
  compareParties, interleavings, judgeParties, partiesFaults, partiesReference, recoveryFaults,
  type PFault, type PInput, type PRun, type PSchedule,
} from './request-parties-reference.ts';

const say = (sender: string, token: string, payload: string, malformed?: boolean): PInput =>
  ({ do: 'submit', item: { sender, token, operation: 'message', payload, ...(malformed ? { malformed } : {}) } });
const release = (token: string): PInput => ({ do: 'submit', item: { sender: 'steward', token, operation: 'release', payload: 'finding 4' } });

// Barbara's table, the steward's client, and Lienhart's table offline for two submissions.
const outbox: PSchedule = { name: 'outbox', inputs: [
  say('barbara', 'b-1', 'I follow.'),
  say('barbara', 'b-2', '“Halt, he said.', true),
  release('s-1'),
  { do: 'world', releasable: true },
  release('s-2'),
  { do: 'disconnect', sender: 'lienhart' },
  say('lienhart', 'l-1', 'I pay.'),
  say('lienhart', 'l-2', 'I leave.'),
  { do: 'reconnect', sender: 'lienhart' },
] };

// Two independent senders, each with two items: every order is a schedule of its own (section 12).
const orders = interleavings('orders', [say('lienhart', 'l-1', 'I pay.'), say('lienhart', 'l-2', 'I leave.')],
  [say('barbara', 'b-1', 'I follow.'), say('barbara', 'b-2', 'I wait.')]);

const lines = (r: PRun) => r.trace.map((m) => `${m.way} ${m.sender} ${m.token} ${m.what} ${m.content}${m.delivered ? '' : ' (lost)'}`);
const said = (r: PRun) => r.store.flatMap((c) => c.entries.map((e) => e.token));
/** The `i`th fault that fell is `f`, and fell at its own boundary: the counter it names, as it stood then. */
const fellAt = (r: PRun, i: number, f: PFault) => {
  const x = r.fell[i];
  if (!x || JSON.stringify(x.fault) !== JSON.stringify(f)) return false;
  if (f.kind === 'killed' || f.kind === 'write failed') return x.at.calls === f.commit;
  if (f.kind === 'party killed') return x.at.party === f.boundary;
  return x.at.messages === f.message - 1;
};

describe('R, part 4: parties, transport and a second fault (Part 8, sections 6, 12 and 13)', () => {
  it('sends one item at a time per sender, reconciling each by a status question first, and keeps each final state with its receipt', () => {
    const run = partiesReference(outbox);
    // The opening; b-1's batch; b-2's refusal; s-1 refused and s-2 granted (no batch); l-1 and l-2, in sequence order.
    deepStrictEqual(run.store.map((c) => c.entries.map((e) => e.token)), [[], ['b-1'], [], [], [], ['l-1'], ['l-2']]);
    deepStrictEqual(lines(run).slice(0, 4), [
      'in barbara b-1 question status', 'out barbara b-1 status unknown',
      'in barbara b-1 request {"operation":"message","payload":"I follow."}', 'out barbara b-1 reply {"answer":"wrote","batches":[1],"reply":"said"}',
    ]);
    deepStrictEqual(Object.fromEntries(Object.entries(run.outboxes).map(([s, b]) => [s, b.map((i) => `${i.seq}:${i.token}:${i.state}`)])), {
      barbara: ['1:b-1:taken', '2:b-2:refused'], steward: ['1:s-1:refused', '2:s-2:taken'], lienhart: ['1:l-1:taken', '2:l-2:taken'],
    });
    for (const i of Object.values(run.outboxes).flat()) strictEqual(i.receipt?.token, i.token);
    // While Lienhart was offline both his items waited, queued, and nothing of them was sent until he reconnected.
    const firstL = run.trace.findIndex((m) => m.sender === 'lienhart');
    ok(run.trace.slice(0, firstL).every((m) => m.sender !== 'lienhart') && run.store.findIndex((c) => c.entries.some((e) => e.token === 'l-1')) === 5);
    deepStrictEqual(run.party.filter((b) => b.sender === 'lienhart').map((b) => `${b.token} ${b.moment}`),
      ['l-1 durable', 'l-2 durable', 'l-1 sent', 'l-1 answered', 'l-1 final', 'l-2 sent', 'l-2 answered', 'l-2 final']);
    deepStrictEqual(judgeParties(run, run), []);
  });

  it('a request lost on its way in is resent with its token after *unknown*; a reply lost on its way back is taken from *answered*', () => {
    const clean = partiesReference(outbox);
    const req = clean.trace.find((m) => m.token === 'b-1' && m.what === 'request')!;
    const lostIn = partiesReference(outbox, [{ kind: 'lost', message: req.n }]);
    deepStrictEqual(lines(lostIn).slice(0, 6), [
      'in barbara b-1 question status', 'out barbara b-1 status unknown', 'in barbara b-1 request {"operation":"message","payload":"I follow."} (lost)',
      'in barbara b-1 question status', 'out barbara b-1 status unknown', 'in barbara b-1 request {"operation":"message","payload":"I follow."}',
    ]);
    const rep = clean.trace.find((m) => m.token === 'b-1' && m.what === 'reply')!;
    const lostOut = partiesReference(outbox, [{ kind: 'lost', message: rep.n }]);
    deepStrictEqual(lines(lostOut).slice(3, 6), [
      'out barbara b-1 reply {"answer":"wrote","batches":[1],"reply":"said"} (lost)',
      'in barbara b-1 question status', 'out barbara b-1 status answered {"answer":"wrote","batches":[1],"reply":"said"}',
    ]);
    for (const r of [lostIn, lostOut]) {
      deepStrictEqual(judgeParties(clean, r), []);
      deepStrictEqual(r.store, clean.store, 'a lost message writes nothing more');
    }
  });

  it('a party killed once its item is sent never hears the reply; restarted, it reconciles and takes the receipt, admitted once', () => {
    const clean = partiesReference(outbox);
    const sent = clean.party.find((b) => b.token === 'l-1' && b.moment === 'sent')!;
    const run = partiesReference(outbox, [{ kind: 'party killed', boundary: sent.n }]);
    const l1 = lines(run).filter((x) => x.includes(' l-1 '));
    deepStrictEqual(l1.slice(3), ['out lienhart l-1 reply {"answer":"wrote","batches":[2],"reply":"said"} (lost)',
      'in lienhart l-1 question status', 'out lienhart l-1 status answered {"answer":"wrote","batches":[2],"reply":"said"}']);
    deepStrictEqual(run.store, clean.store);
    deepStrictEqual(compareParties(clean, run), ['trace', 'party', 'faults']);
    deepStrictEqual(judgeParties(clean, run), []);
  });

  it('every single fault at every boundary of each schedule, every order included, keeps G', () => {
    let runs = 0;
    const kinds = new Set<string>();
    for (const s of [outbox, ...orders]) {
      const clean = partiesReference(s);
      deepStrictEqual(judgeParties(clean, clean), []);
      for (const f of partiesFaults(s)) {
        const run = partiesReference(s, [f]);
        strictEqual(run.fired, 1, `${s.name} ${JSON.stringify(f)} never fell`);
        ok(fellAt(run, 0, f), `${s.name} ${JSON.stringify(f)} fell elsewhere`);
        deepStrictEqual(judgeParties(clean, run), [], `${s.name} ${JSON.stringify(f)}`);
        kinds.add(f.kind);
        runs += 1;
      }
    }
    deepStrictEqual([...kinds].sort(), ['engine killed', 'killed', 'lost', 'party killed', 'write failed']);
    ok(runs >= 600, `${runs} runs`);
  });

  it('after each single fault, every boundary of its recovery faulted once keeps G, G1 judged against the store at each fault', () => {
    let runs = 0, second = 0;
    for (const s of [outbox, ...orders]) {
      const clean = partiesReference(s);
      for (const f of partiesFaults(s)) for (const g of recoveryFaults(s, f)) {
        const run = partiesReference(s, [f, g]);
        const name = `${s.name} ${JSON.stringify(f)} then ${JSON.stringify(g)}`;
        strictEqual(run.fired, 2, `${name}: both faults fell`);
        ok(fellAt(run, 0, f) && fellAt(run, 1, g), `${name}: each fell at its own boundary`);
        ok(run.fell[1]!.at.calls >= run.recovery!.from.calls && run.fell[1]!.at.messages >= run.recovery!.from.messages, `${name}: the second fell in the recovery`);
        deepStrictEqual(judgeParties(clean, run), [], name);
        if (run.engineFaults.length === 2) second += 1;
        runs += 1;
      }
    }
    ok(second > 100, `${second} runs with two engine faults`);
    ok(runs > second, `${runs} runs`);
  });

  it('a kill at the reopening, with the opening durable, opens a third life; phase 1 judged after each', () => {
    const clean = partiesReference(outbox);
    const run = partiesReference(outbox, [{ kind: 'killed', commit: 2, moment: 'reported' }, { kind: 'killed', commit: 3, moment: 'reported' }]);
    deepStrictEqual(run.store.slice(0, 4).map((c) => c.records.map((r) => (r.kind === 'opening' ? `opening ${r.life}` : `${r.kind} ${r.token}`))),
      [['opening 1'], ['admission b-1', 'receipt b-1'], ['opening 2'], ['opening 3']]);
    strictEqual(run.engineFaults.length, 2);
    deepStrictEqual(run.engineFaults.map((f) => [f.atFault.length, f.afterPhase1?.length]), [[2, undefined], [3, 4]]);
    deepStrictEqual(judgeParties(clean, run), []);
  });

  it('each order of two independent senders is its own schedule, with its own book', () => {
    strictEqual(orders.length, 6);
    const books = new Set(orders.map((s) => said(partiesReference(s)).join(' ')));
    deepStrictEqual([...books].sort(), ['b-1 b-2 l-1 l-2', 'b-1 l-1 b-2 l-2', 'b-1 l-1 l-2 b-2', 'l-1 b-1 b-2 l-2', 'l-1 b-1 l-2 b-2', 'l-1 l-2 b-1 b-2']);
    for (const s of orders) {
      const r = partiesReference(s);
      ok(said(r).indexOf('l-1') < said(r).indexOf('l-2') && said(r).indexOf('b-1') < said(r).indexOf('b-2'), 'each sender\'s items keep their order');
    }
  });

  it('judges the device order on its own: final before the next send, reconciliation before each send, sent and admitted as composed (M1.23od-r0-F1)', () => {
    const clean = partiesReference(outbox);
    const has = (r: string[], what: string) => ok(r.some((x) => x.startsWith(what)), `${what} in ${JSON.stringify(r)}`);
    const bnd = (r: PRun, token: string, moment: string) => r.party.find((b) => b.token === token && b.moment === moment)!;
    const req = (r: PRun, token: string) => r.trace.find((m) => m.what === 'request' && m.token === token)!;
    // R keeps the rule: each item's final boundary, its receipt durable on the device, comes before the next item is sent.
    ok(bnd(clean, 'l-1', 'final').ev < req(clean, 'l-2').ev && bnd(clean, 'l-1', 'final').item!.receipt!.token === 'l-1');
    // Early send with the ledger and the final box unchanged: l-1's final boundary moved after l-2's.
    const late = (r: PRun): PRun => ({ ...r, party: r.party.map((b) => (b === bnd(r, 'l-1', 'final') ? { ...b, ev: bnd(r, 'l-2', 'final').ev + 0.5 } : b)) });
    has(judgeParties(clean, late(clean)), 'section 6: lienhart\'s l-2 sent before l-1 was final');
    deepStrictEqual(compareParties(clean, late(clean)), ['party']);
    // The same with a second fault between those boundaries: Lienhart killed with l-1 answered, then the engine killed
    // as his reconciliation arrives. The lawful run holds G; the early send in it does not.
    const answered = bnd(clean, 'l-1', 'answered');
    const once = partiesReference(outbox, [{ kind: 'party killed', boundary: answered.n }]);
    const q = once.trace.find((m) => m.what === 'question' && m.token === 'l-1' && m.ev > bnd(once, 'l-1', 'answered').ev)!;
    const twice = partiesReference(outbox, [{ kind: 'party killed', boundary: answered.n }, { kind: 'engine killed', message: q.n, moment: 'arrive' }]);
    strictEqual(twice.fired, 2);
    deepStrictEqual(judgeParties(clean, twice), []);
    ok(bnd(twice, 'l-1', 'final').ev < req(twice, 'l-2').ev);
    has(judgeParties(clean, late(twice)), 'section 6: lienhart\'s l-2 sent before l-1 was final');
    // A send with no reconciliation first.
    const unasked: PRun = { ...clean, trace: clean.trace.filter((m) => !(m.token === 'l-2' && (m.what === 'question' || m.content === 'unknown'))) };
    has(judgeParties(clean, unasked), 'section 6: lienhart\'s l-2 sent without its reconciliation');
    // A request sent otherwise than composed, and an item admitted otherwise than composed.
    const altered: PRun = { ...clean, trace: clean.trace.map((m) => (m === req(clean, 'b-1') ? { ...m, content: '{"operation":"message","payload":"I flee."}' } : m)) };
    has(judgeParties(clean, altered), 'section 6: barbara\'s b-1 sent otherwise than composed');
    const reworded: PRun = { ...clean, outboxes: { ...clean.outboxes, barbara: clean.outboxes.barbara!.map((i) => (i.seq === 1 ? { ...i, payload: 'I flee.' } : i)) } };
    has(judgeParties(clean, reworded), 'G4: barbara\'s item 1 admitted otherwise than composed');
    // An answer taken with none delivered; a reply sent before its receipt was durable (P8-I1).
    const undelivered: PRun = { ...clean, trace: clean.trace.map((m) => (m.token === 'b-1' && m.way === 'out' && m.what === 'reply' ? { ...m, delivered: false } : m)) };
    has(judgeParties(clean, undelivered), 'section 6: barbara took b-1\'s answer without one delivered');
    const b1 = clean.store.findIndex((c) => c.entries.some((e) => e.token === 'b-1'));
    const early: PRun = { ...clean, commits: clean.commits.map((c) => (c.n === clean.store[b1]!.n ? { ...c, ev: clean.trace.find((m) => m.token === 'b-1' && m.what === 'reply')!.ev + 0.5 } : c)) };
    has(judgeParties(clean, early), 'P8-I1: b-1\'s answer sent before its receipt was durable');
  });

  it('keeps the durable prefix across a second fault, and phase 1 writes exactly one opening record (M1.23od-r0-F2)', () => {
    const clean = partiesReference(outbox);
    const has = (r: string[], what: string) => ok(r.some((x) => x.startsWith(what)), `${what} in ${JSON.stringify(r)}`);
    // Killed after b-1 is durable, then killed again as phase 1's opening is reported: G holds.
    const run = partiesReference(outbox, [{ kind: 'killed', commit: 3, moment: 'before' }, { kind: 'killed', commit: 4, moment: 'in the store', present: false }]);
    deepStrictEqual(run.engineFaults.map((f) => [f.atFault.length, f.afterPhase1?.length]), [[2, undefined], [2, 3]]);
    deepStrictEqual(judgeParties(clean, run), []);
    // Sol's history: the second fault's store lost b-1's commit, and a resend rebuilt the same final store.
    const [o, b] = [run.store[0]!, run.store[1]!];
    const opening2 = { n: 2, entries: [], records: [{ kind: 'opening' as const, life: 2 }] };
    const truncated: PRun = { ...run, engineFaults: [{ atFault: [o, b] }, { atFault: [o], afterPhase1: [o, opening2] }] };
    has(judgeParties(clean, truncated), 'G1: fault 2 found durable history lost or changed');
    // A cut phase 1 that wrote more than its opening before the next fault.
    const more: PRun = { ...run, engineFaults: [{ atFault: [o, b] }, { atFault: [o, b, run.store[1]!, run.store[2]!], afterPhase1: [o, b, run.store[1]!, run.store[2]!, run.store[2]!] }] };
    has(judgeParties(clean, more), 'G1: fault 2 cut phase 1 after fault 1, which wrote more than its opening');
    // An empty administrative commit is no opening.
    const empty: PRun = { ...run, engineFaults: [run.engineFaults[0]!, { ...run.engineFaults[1]!, afterPhase1: [o, b, { n: 3, entries: [], records: [] }] }] };
    has(judgeParties(clean, empty), 'G1: phase 1 after fault 2 wrote other than one opening commit');
    // The final store must keep the last phase 1's history.
    const lost: PRun = { ...run, store: run.store.filter((c) => c !== b) };
    has(judgeParties(clean, lost), 'G1: the final store lost or changed durable history');
  });

  it('has teeth: broken parties and damaged runs fail G', () => {
    const clean = partiesReference(outbox);
    const sent = clean.party.find((b) => b.token === 'l-1' && b.moment === 'sent')!;
    const durable = clean.party.find((b) => b.token === 'l-1' && b.moment === 'durable')!;
    const kill: PFault = { kind: 'party killed', boundary: sent.n };
    const has = (r: string[], what: string) => ok(r.some((x) => x.startsWith(what)), `${what} in ${JSON.stringify(r)}`);
    has(judgeParties(clean, partiesReference(outbox, [kill], 'new-token')), 'G4: lienhart\'s item 1 resent under a new token');
    has(judgeParties(clean, partiesReference(outbox, [kill], 'drop-pending')), 'G4: lienhart\'s item 1 lost');
    has(judgeParties(clean, partiesReference(outbox, [{ kind: 'party killed', boundary: durable.n + 1 }], 'reorder')), 'R8');
    // A forged receipt kept on the device; a second opening with no fault; a doubled admission; a changed history.
    const forged: PRun = { ...clean, outboxes: { ...clean.outboxes, barbara: clean.outboxes.barbara!.map((i) => (i.seq === 1 ? { ...i, receipt: { ...i.receipt!, reply: 'refused' } } : i)) } };
    has(judgeParties(clean, forged), 'G2: barbara\'s item 1 holds another receipt');
    const extra: PRun = { ...clean, store: [...clean.store, { n: 8, entries: [], records: [{ kind: 'opening', life: 2 }] }] };
    has(judgeParties(clean, extra), 'G7');
    const twice: PRun = { ...clean, store: [...clean.store, { n: 8, entries: [], records: [clean.store[1]!.records[0]!] }] };
    has(judgeParties(clean, twice), 'G4: b-1 admitted 2 times');
    const run = partiesReference(outbox, [{ kind: 'killed', commit: 3, moment: 'reported' }]);
    const rewritten: PRun = { ...run, engineFaults: [{ ...run.engineFaults[0]!, afterPhase1: [run.store[0]!, run.store[3]!] }] };
    has(judgeParties(clean, rewritten), 'G1');
  });
});
