// What a request's token, claim, admission and receipt must come to: Part 8, section 5 (*Claim, admission,
// receipt*; *Resends, and what is not an answer*; *Waits*), section 7 (*A submission*), case P8-L11 (section 16),
// X2 (section 13). Written from the specification, without the engine. M1.10 binds its writer to
// `RequestsUnderTest` by playing each schedule on a made-up campaign (F1: Lienhart at an examination nothing
// prepared; Barbara at her own table; the conformance preparer) and reporting one chronological trace
// (request-trace.ts): every durable commit, and every reply and status sent, lost ones included.
// requests.test.ts runs a small reference and broken traces.
import { auditRequests, type Answer, type Event, type Expected, type Sender, type Status } from './request-trace.ts';

export type Op = 'glance' | 'ask' | 'choose' | 'message' | 'submission' | 'next';

export type Step =
  /** A sender sends a request with this token. The operation and `words` (its canonical payload) make its digest:
   * the same token with another operation or other words is a mismatch. `hold`: the writer is kept from taking it
   * until a `release`. */
  | { readonly do: 'send'; readonly sender: Sender; readonly token: string; readonly op: Op; readonly words: string; readonly hold?: boolean }
  /** The next reply sent toward this token's sender is lost (it is still in the trace, `lost`). */
  | { readonly do: 'lose'; readonly token: string }
  /** Every open wait's deadline comes due and the writer settles it *waiting*. */
  | { readonly do: 'timer' }
  /** The occasion's finding is delivered and committed, a second after the timer. */
  | { readonly do: 'finding' }
  /** The scene the `choose` was drawn in changes. */
  | { readonly do: 'scene' }
  /** A held request is taken by the writer. */
  | { readonly do: 'release' }
  /** The engine killed and the book opened again: only what is durable survives, and memory (claims) is empty. */
  | { readonly do: 'restart' }
  /** The held `next`'s head is committed with its admission; its later stage's write fails; the engine opens again
   * and finishes it from its admission before its caller has seen `engine-fault`. */
  | { readonly do: 'fail-stage' };

/** What a sender received for a token: an answer from its receipt, or a transport status. */
export type Got = Answer | { readonly status: Status };

export interface Case {
  readonly name: string;
  readonly rule: string;
  readonly steps: readonly Step[];
  /** Every request that must be admitted and answered, exactly; nothing else may be. */
  readonly requests: readonly Expected[];
  /** What each sender received for each token (`sender token`), in order, lost sends excluded. */
  readonly received: Readonly<Record<string, readonly Got[]>>;
}

export type RequestsUnderTest = (steps: readonly Step[]) => Promise<{ readonly trace: readonly Event[] }>;

const L = 'lienhart' as const;
const glance = { do: 'send', sender: L, token: 'tok-glance-exam-0001', op: 'glance', words: '{"look":"the ledger"}' } as const;
const ask = { do: 'send', sender: L, token: 'tok-ask-exam-000002', op: 'ask', words: '{"occasion":"exam"}' } as const;
const WAITING: Answer = { answer: 'waiting', body: 'waiting-step' };
const glanceX: Expected = { token: glance.token, sender: L, operation: 'glance', payload: glance.words, reply: WAITING, owned: ['wait', 'waiting-step', 'settled'], receiptWith: 'settled', deliverable: false };

const said = { do: 'send', sender: L, token: 'tok-said-greeting-01', op: 'message', words: '{"character":"hans","text":"I greet the clerk."}' } as const;
const WROTE: Answer = { answer: 'wrote', body: 'said' };
const saidX: Expected = { token: said.token, sender: L, operation: 'message', payload: said.words, reply: WROTE, owned: ['said'], atomic: true, deliverable: true };

const choose = (token: string) => ({ do: 'send', sender: L, token, op: 'choose', words: '{"of":"which door"}' } as const);
const sub = { do: 'send', sender: 'preparer', token: 'sub-3f1c0a9e5d7b2c4f6a8e0d1b3c5f7a9e2d4b6c8e0f1a3c5e7b9d1f3a5c7e', op: 'submission', words: '{"run":"exam:1:1","ordinal":1}' } as const;
const REFUSED: Answer = { answer: 'refused', refusals: [
  { code: 'clue-unsupported', path: '/clues/0/text', fix: 'cite an entry the clue rests on' },
  { code: 'path-unknown', path: '/answers/2/path', fix: 'name a path the occasion offers' },
] };
const next = { do: 'send', sender: L, token: 'tok-next-turn-000001', op: 'next', words: '{"until":"turn"}' } as const;

export const cases: readonly Case[] = [
  {
    name: 'a glance ended waiting, its reply lost, the finding a second later, the token resent; then a fresh ask',
    rule: 'P8-L11; section 5, a glance settled by its deadline is answered *waiting*; a fresh ask gets the finding, replayed',
    steps: [glance, { do: 'lose', token: glance.token }, { do: 'timer' }, { do: 'finding' }, glance, ask],
    requests: [glanceX, { token: ask.token, sender: L, operation: 'ask', payload: ask.words, reply: { answer: 'replayed', body: 'finding' }, owned: [], atomic: true, deliverable: false }],
    received: { [`lienhart ${glance.token}`]: [WAITING], [`lienhart ${ask.token}`]: [{ answer: 'replayed', body: 'finding' }] },
  },
  {
    name: 'the same glance with the engine killed before its reply',
    rule: 'P8-L11; section 9, a settled wait\'s receipt is durable with it',
    steps: [glance, { do: 'lose', token: glance.token }, { do: 'timer' }, { do: 'restart' }, glance, { do: 'finding' }, glance],
    requests: [glanceX],
    received: { [`lienhart ${glance.token}`]: [WAITING, WAITING] },
  },
  {
    name: 'a choose asked again after its draw, the reply lost, the scene changed, the token resent',
    rule: 'P8-L11; section 5, a reply rendered from the receipt and the admitted request; R-AZ-009',
    steps: [choose('tok-choose-door-0001'), choose('tok-choose-door-0002'), { do: 'lose', token: 'tok-choose-door-0002' }, { do: 'scene' }, choose('tok-choose-door-0002')],
    requests: [
      { token: 'tok-choose-door-0001', sender: L, operation: 'choose', payload: '{"of":"which door"}', reply: { answer: 'wrote', body: 'choice:left-door' }, owned: ['draw', 'choice'], atomic: true, deliverable: true },
      { token: 'tok-choose-door-0002', sender: L, operation: 'choose', payload: '{"of":"which door"}', reply: { answer: 'replayed', body: 'choice:left-door' }, owned: [], atomic: true, deliverable: true },
    ],
    received: {
      'lienhart tok-choose-door-0001': [{ answer: 'wrote', body: 'choice:left-door' }],
      'lienhart tok-choose-door-0002': [{ answer: 'replayed', body: 'choice:left-door' }],
    },
  },
  {
    name: 'the same token from Barbara, from Lienhart with other words, and as another operation with the same words: open, answered, after a restart',
    rule: 'P8-L11; section 5, checked in order: token-foreign naming nothing, token-mismatch on operation or digest, neither admitted nor a receipt',
    steps: [
      { ...said, hold: true }, { ...said, sender: 'barbara' }, { ...said, words: '{"character":"hans","text":"I insult the clerk."}' }, { ...said, op: 'ask' },
      { do: 'release' },
      { ...said, sender: 'barbara' }, { ...said, words: '{"character":"hans","text":"I insult the clerk."}' }, { ...said, op: 'ask' },
      { do: 'restart' },
      { ...said, sender: 'barbara' }, { ...said, words: '{"character":"hans","text":"I insult the clerk."}' }, { ...said, op: 'ask' }, said,
    ],
    requests: [saidX],
    received: {
      [`lienhart ${said.token}`]: [{ status: 'token-mismatch' }, { status: 'token-mismatch' }, WROTE, { status: 'token-mismatch' }, { status: 'token-mismatch' }, { status: 'token-mismatch' }, { status: 'token-mismatch' }, WROTE],
      [`barbara ${said.token}`]: [{ status: 'token-foreign' }, { status: 'token-foreign' }, { status: 'token-foreign' }],
    },
  },
  {
    name: 'a token resent before its first commit waits for the one worker',
    rule: 'P8-L11; section 5, one worker serves one claim; only an exact match waits for it',
    steps: [{ ...said, hold: true }, said, { do: 'release' }],
    requests: [saidX],
    received: { [`lienhart ${said.token}`]: [WROTE, WROTE] },
  },
  {
    name: 'a preparer\'s submission refused with two faults, its reply lost, resent',
    rule: 'P8-L11; section 7, the refusal\'s receipt holds the refusals list as the writer gave it; a resend is no second refusal',
    steps: [sub, { do: 'lose', token: sub.token }, sub],
    requests: [{ token: sub.token, sender: 'preparer', operation: 'submission', payload: sub.words, reply: REFUSED, owned: [], atomic: true, deliverable: false }],
    received: { [`preparer ${sub.token}`]: [REFUSED] },
  },
  {
    name: 'a next whose later stage\'s write fails, recovered before its caller sees engine-fault',
    rule: 'P8-L11; section 5, the token on every batch\'s first entry; section 9, step 6, an open request finished from its admission; F1',
    steps: [{ ...next, hold: true }, { do: 'fail-stage' }, next],
    requests: [{ token: next.token, sender: L, operation: 'next', payload: next.words, reply: { answer: 'wrote', body: 'next:run,turn,end' }, owned: ['run', 'turn', 'end'], receiptWith: 'end', deliverable: true }],
    received: { [`lienhart ${next.token}`]: [{ answer: 'wrote', body: 'next:run,turn,end' }] },
  },
];

export function audit(c: Case, outcome: { readonly trace: readonly Event[] }): string[] {
  const bad = auditRequests(outcome.trace, c.requests);
  const got: Record<string, Got[]> = {};
  for (const ev of outcome.trace) {
    if ((ev.e === 'reply' || ev.e === 'status') && !ev.lost) (got[`${ev.to} ${ev.token}`] ??= []).push(ev.e === 'reply' ? ev.reply : { status: ev.status });
  }
  for (const key of new Set([...Object.keys(got), ...Object.keys(c.received)])) {
    if (JSON.stringify(got[key] ?? []) !== JSON.stringify(c.received[key] ?? [])) bad.push(`${key} received ${JSON.stringify(got[key] ?? [])}, not ${JSON.stringify(c.received[key] ?? [])}`);
  }
  return bad;
}

export function check(c: Case, outcome: { readonly trace: readonly Event[] }): void {
  const bad = audit(c, outcome);
  if (bad.length > 0) throw new Error(`${c.name}:\n  ${bad.join('\n  ')}`);
}
