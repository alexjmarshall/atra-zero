// What a request's token, claim, admission and receipt must come to: Part 8, section 5 (*Claim, admission,
// receipt*; *Resends, and what is not an answer*; *Waits*), case P8-L11 (section 16), X2 (section 13). Written
// from the specification, without the engine. M1.10 binds its writer to `RequestsUnderTest` by playing each
// schedule on a made-up campaign (F1: Lienhart at an examination nothing prepared; Barbara at her own table; the
// conformance preparer) and reporting every reply each sender received and every commit; requests.test.ts runs a
// small reference and broken copies.

export type Sender = 'lienhart' | 'barbara' | 'preparer';

export type Step =
  /** A sender sends a request with this token. `words` stand for its operation and payload: the same token with
   * other words is another digest. `hold`: the writer is kept from taking it until a `release`. */
  | { readonly do: 'send'; readonly sender: Sender; readonly token: string; readonly op: 'glance' | 'ask' | 'choose' | 'said' | 'submission' | 'next'; readonly words: string; readonly hold?: boolean }
  /** The next reply sent toward this token's sender is lost. */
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
  /** The open `next`'s later stage's write fails; the engine faults, opens again and finishes it from its
   * admission before its caller has seen `engine-fault`. */
  | { readonly do: 'fail-stage' };

/** A reply a sender received: an answer (from a receipt), or a transport status (never an answer). */
export type Reply =
  | { readonly answer: 'wrote' | 'replayed' | 'found' | 'waiting' | 'refused'; readonly body: string }
  | { readonly status: 'token-foreign' | 'token-mismatch' | 'engine-fault'; readonly body: string };

export interface Commit {
  /** The admission's token and authenticated sender and words, if this commit admits a request. */
  readonly admits?: { readonly token: string; readonly sender: Sender; readonly words: string };
  /** The receipt this commit writes, by token. */
  readonly receipt?: { readonly token: string; readonly answer: string; readonly body: string };
  readonly records: readonly string[];
}

export interface Outcome {
  /** Every reply received, in order. */
  readonly replies: readonly { readonly to: Sender; readonly token: string; readonly reply: Reply }[];
  /** Every commit durable at the end, in order. */
  readonly commits: readonly Commit[];
}

export interface Case {
  readonly name: string;
  readonly rule: string;
  readonly steps: readonly Step[];
  /** The replies each sender received for each token (`sender token`), in order. */
  readonly expect: Readonly<Record<string, readonly Reply[]>>;
}

export type RequestsUnderTest = (steps: readonly Step[]) => Promise<Outcome>;

const glance = { do: 'send', sender: 'lienhart', token: 'tok-glance-exam-0001', op: 'glance', words: 'glance at the ledger' } as const;
const FOREIGN: Reply = { status: 'token-foreign', body: '' };
const MISMATCH: Reply = { status: 'token-mismatch', body: '' };
const said = { do: 'send', sender: 'lienhart', token: 'tok-said-greeting-01', op: 'said', words: 'I greet the clerk.' } as const;
const barbara = { ...said, sender: 'barbara', words: 'I greet the clerk.' } as const;
const otherWords = { ...said, words: 'I insult the clerk.' } as const;
const WROTE: Reply = { answer: 'wrote', body: 'said:greeting' };

export const cases: readonly Case[] = [
  {
    name: 'a glance ended waiting, its reply lost, the finding a second later, the token resent; then a fresh ask',
    rule: 'P8-L11; section 5, a glance settled by its deadline is answered *waiting*; a fresh ask gets the finding, replayed',
    steps: [glance, { do: 'lose', token: glance.token }, { do: 'timer' }, { do: 'finding' }, glance,
      { do: 'send', sender: 'lienhart', token: 'tok-ask-exam-000002', op: 'ask', words: 'ask the exam again' }],
    expect: {
      'lienhart tok-glance-exam-0001': [{ answer: 'waiting', body: 'waiting-step' }],
      'lienhart tok-ask-exam-000002': [{ answer: 'replayed', body: 'finding' }],
    },
  },
  {
    name: 'the same glance with the engine killed before its reply',
    rule: 'P8-L11; section 9, a settled wait\'s receipt is durable with it',
    steps: [glance, { do: 'lose', token: glance.token }, { do: 'timer' }, { do: 'restart' }, glance, { do: 'finding' }, glance],
    expect: { 'lienhart tok-glance-exam-0001': [{ answer: 'waiting', body: 'waiting-step' }, { answer: 'waiting', body: 'waiting-step' }] },
  },
  {
    name: 'a choose asked again after its draw, the reply lost, the scene changed, the token resent',
    rule: 'P8-L11; section 5, a reply rendered from the receipt and the admitted request; R-AZ-009',
    steps: [
      { do: 'send', sender: 'lienhart', token: 'tok-choose-door-0001', op: 'choose', words: 'which door' },
      { do: 'send', sender: 'lienhart', token: 'tok-choose-door-0002', op: 'choose', words: 'which door' },
      { do: 'lose', token: 'tok-choose-door-0002' }, { do: 'scene' },
      { do: 'send', sender: 'lienhart', token: 'tok-choose-door-0002', op: 'choose', words: 'which door' },
    ],
    expect: {
      'lienhart tok-choose-door-0001': [{ answer: 'wrote', body: 'choice:left-door' }],
      'lienhart tok-choose-door-0002': [{ answer: 'replayed', body: 'choice:left-door' }],
    },
  },
  {
    name: 'the same token from Barbara and from Lienhart with other words, open, answered, and after a restart',
    rule: 'P8-L11; section 5, checked in order: token-foreign naming nothing, token-mismatch, neither a receipt',
    steps: [{ ...said, hold: true }, barbara, otherWords, { do: 'release' }, barbara, otherWords, { do: 'restart' }, barbara, otherWords, said],
    expect: {
      'lienhart tok-said-greeting-01': [MISMATCH, WROTE, MISMATCH, MISMATCH, WROTE],
      'barbara tok-said-greeting-01': [FOREIGN, FOREIGN, FOREIGN],
    },
  },
  {
    name: 'a token resent before its first commit waits for the one worker',
    rule: 'P8-L11; section 5, one worker serves one claim; only an exact match waits for it',
    steps: [{ ...said, hold: true }, said, { do: 'release' }],
    expect: { 'lienhart tok-said-greeting-01': [WROTE, WROTE] },
  },
  {
    name: 'a preparer\'s submission refused with two faults, its reply lost, resent',
    rule: 'P8-L11; section 7, the refusal\'s receipt holds the refusals list; a resend is no second refusal',
    steps: [
      { do: 'send', sender: 'preparer', token: 'sub-exam-run1-ordinal1', op: 'submission', words: 'two faults' },
      { do: 'lose', token: 'sub-exam-run1-ordinal1' },
      { do: 'send', sender: 'preparer', token: 'sub-exam-run1-ordinal1', op: 'submission', words: 'two faults' },
    ],
    expect: { 'preparer sub-exam-run1-ordinal1': [{ answer: 'refused', body: 'refusals:/clues/0/text,/answers/2/path' }] },
  },
  {
    name: 'a next whose later stage\'s write fails, recovered before its caller sees engine-fault',
    rule: 'P8-L11; section 9, step 6, an open request finished from its admission; F1',
    steps: [
      { do: 'send', sender: 'lienhart', token: 'tok-next-turn-000001', op: 'next', words: 'next', hold: true },
      { do: 'fail-stage' },
      { do: 'send', sender: 'lienhart', token: 'tok-next-turn-000001', op: 'next', words: 'next' },
    ],
    expect: { 'lienhart tok-next-turn-000001': [{ answer: 'wrote', body: 'next:run,turn,end' }] },
  },
];

export function audit(c: Case, outcome: Outcome): string[] {
  const bad: string[] = [];
  const got: Record<string, Reply[]> = {};
  for (const r of outcome.replies) (got[`${r.to} ${r.token}`] ??= []).push(r.reply);
  for (const key of new Set([...Object.keys(got), ...Object.keys(c.expect)])) {
    if (JSON.stringify(got[key] ?? []) !== JSON.stringify(c.expect[key] ?? [])) {
      bad.push(`${key} received ${JSON.stringify(got[key] ?? [])}, not ${JSON.stringify(c.expect[key] ?? [])}`);
    }
  }
  // The first sender of each token owns it; nothing of anyone else's, or of other words, is admitted.
  const owner = new Map<string, { sender: Sender; words: string }>();
  for (const s of c.steps) if (s.do === 'send' && !owner.has(s.token)) owner.set(s.token, { sender: s.sender, words: s.words });
  const admitted = new Set<string>();
  const receipted = new Set<string>();
  for (const commit of outcome.commits) {
    if (commit.admits) {
      const o = owner.get(commit.admits.token);
      if (admitted.has(commit.admits.token)) bad.push(`${commit.admits.token} admitted twice`);
      admitted.add(commit.admits.token);
      if (!o || o.sender !== commit.admits.sender || o.words !== commit.admits.words) bad.push(`${commit.admits.token} admitted for ${commit.admits.sender} (${commit.admits.words}), not its owner`);
    }
    if (commit.receipt) {
      if (receipted.has(commit.receipt.token)) bad.push(`${commit.receipt.token} has two receipts`);
      receipted.add(commit.receipt.token);
    }
  }
  if (outcome.commits.reduce((n, cm) => n + cm.records.filter((r) => r === 'end').length, 0) > 1) bad.push('a next ended twice');
  // A status is never an answer, names nothing, and is never sent for a token's own exact resend.
  for (const r of outcome.replies) if ('status' in r.reply && r.reply.body !== '') bad.push(`${r.reply.status} to ${r.to} names ${r.reply.body}`);
  return bad;
}

export function check(c: Case, outcome: Outcome): void {
  const bad = audit(c, outcome);
  if (bad.length > 0) throw new Error(`${c.name}:\n  ${bad.join('\n  ')}`);
}
