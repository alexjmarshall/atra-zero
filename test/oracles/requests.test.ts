// The requests oracle (requests-vectors.ts) against a small reference of section 5's claims, admissions and
// receipts, and broken copies of it that the oracle must catch (X2 and the rest). The reference only models what
// section 5 asks; M1.10 binds the writer to the same `check()`.
import { ok } from 'node:assert/strict';
import { test } from 'node:test';
import { audit, cases, check, type Commit, type Outcome, type Reply, type Sender, type Step } from './requests-vectors.ts';

interface Flaws {
  /** X2: answers a resent token from the occasion or scene as it now stands, not from its receipt. */
  readonly answersFromNow?: boolean;
  /** Checks the digest before the sender: a foreign token is called a mismatch. */
  readonly digestFirst?: boolean;
  /** A status that names the owner's request. */
  readonly leaks?: boolean;
  /** Checks a resend only against the claims in memory, so after a restart a foreign token is admitted afresh. */
  readonly claimsOnly?: boolean;
  /** A second worker for a resend that arrives before the first commit. */
  readonly twoWorkers?: boolean;
  /** Judges a resent submission again, writing a second refusal. */
  readonly rejudges?: boolean;
  /** Lets the caller of a failed `next` see `engine-fault`, and finishes it again on his resend. */
  readonly showsFault?: boolean;
}

type Send = Extract<Step, { do: 'send' }>;

function reference(flaws: Flaws = {}) {
  return async (steps: readonly Step[]): Promise<Outcome> => {
    const replies: { to: Sender; token: string; reply: Reply }[] = [];
    const commits: Commit[] = [];
    let claims = new Map<string, { sender: Sender; words: string }>();
    const waiters = new Map<string, Send[]>();
    const lost = new Set<string>();
    let held: Send | undefined;
    let found = false;
    let scene = 'left-door';
    const openWaits = new Set<string>();

    const reply = (to: Sender, token: string, r: Reply) => {
      if (lost.delete(token)) return;
      replies.push({ to, token, reply: r });
    };
    const receipt = (token: string) => commits.find((c) => c.receipt?.token === token)?.receipt;
    const admission = (token: string) => commits.find((c) => c.admits?.token === token)?.admits;
    const answerOf = (rc: NonNullable<Commit['receipt']>): Reply => ({ answer: rc.answer as 'wrote', body: rc.body });

    const commitFor = (s: Send) => {
      const admits = { token: s.token, sender: s.sender, words: s.words };
      switch (s.op) {
        case 'glance':
          commits.push({ admits, records: ['wait', 'waiting-step'] });
          openWaits.add(s.token);
          return;
        case 'ask':
          if (found) { commits.push({ admits, receipt: { token: s.token, answer: 'replayed', body: 'finding' }, records: [] }); break; }
          commits.push({ admits, records: ['wait'] }); openWaits.add(s.token); return;
        case 'choose': {
          const drawn = commits.some((c) => c.records.includes('draw'));
          commits.push(drawn
            ? { admits, receipt: { token: s.token, answer: 'replayed', body: `choice:${scene}` }, records: [] }
            : { admits, receipt: { token: s.token, answer: 'wrote', body: `choice:${scene}` }, records: ['draw'] });
          break;
        }
        case 'said': commits.push({ admits, receipt: { token: s.token, answer: 'wrote', body: 'said:greeting' }, records: ['said'] }); break;
        case 'submission': commits.push({ admits, receipt: { token: s.token, answer: 'refused', body: 'refusals:/clues/0/text,/answers/2/path' }, records: ['refusal'] }); break;
        case 'next': commits.push({ admits, receipt: { token: s.token, answer: 'wrote', body: 'next:run,turn,end' }, records: ['run', 'turn', 'end'] }); break;
      }
      const rc = receipt(s.token)!;
      for (const w of [s, ...(waiters.get(s.token) ?? [])]) reply(w.sender, w.token, answerOf(rc));
      waiters.delete(s.token);
    };

    const take = (s: Send) => {
      const claim = claims.get(s.token) ?? (flaws.claimsOnly ? undefined : admission(s.token));
      if (claim) {
        const foreign = claim.sender !== s.sender;
        const mismatch = claim.words !== s.words;
        const leak = flaws.leaks ? claim.words : '';
        if (flaws.digestFirst ? mismatch : foreign) return reply(s.sender, s.token, { status: flaws.digestFirst ? 'token-mismatch' : 'token-foreign', body: leak });
        if (mismatch) return reply(s.sender, s.token, { status: 'token-mismatch', body: leak });
        const rc = receipt(s.token);
        if (rc && !(flaws.rejudges && s.op === 'submission')) {
          if (flaws.answersFromNow && s.op === 'glance' && found) return reply(s.sender, s.token, { answer: 'found', body: 'finding' });
          if (flaws.answersFromNow && s.op === 'choose') return reply(s.sender, s.token, { answer: rc.answer as 'replayed', body: `choice:${scene}` });
          return reply(s.sender, s.token, answerOf(rc));
        }
        if (!rc && !flaws.twoWorkers && held?.token === s.token) { waiters.set(s.token, [...(waiters.get(s.token) ?? []), s]); return; }
        if (!rc && openWaits.has(s.token)) { waiters.set(s.token, [...(waiters.get(s.token) ?? []), s]); return; }
        if (flaws.rejudges && rc) {
          commits.push({ admits: { token: s.token, sender: s.sender, words: s.words }, receipt: rc, records: ['refusal'] });
          return reply(s.sender, s.token, answerOf(rc));
        }
        if (flaws.twoWorkers && !rc) { commitFor(s); return; }
      }
      claims.set(s.token, { sender: s.sender, words: s.words });
      if (s.hold) { held = s; return; }
      commitFor(s);
    };

    const settle = (answer: 'found' | 'waiting') => {
      for (const token of openWaits) {
        const a = admission(token)!;
        const body = answer === 'waiting' ? 'waiting-step' : 'finding';
        const ans = a.words.startsWith('ask') && answer === 'found' ? 'replayed' : answer;
        commits.push({ receipt: { token, answer: ans, body }, records: [`settled-${answer}`] });
        for (const w of [{ sender: a.sender, token } as const, ...(waiters.get(token) ?? [])]) reply(w.sender, token, { answer: ans, body });
        waiters.delete(token);
      }
      openWaits.clear();
    };

    for (const s of steps) {
      switch (s.do) {
        case 'send': take(s); break;
        case 'lose': lost.add(s.token); break;
        case 'timer': settle('waiting'); break;
        case 'finding': settle('found'); found = true; commits.push({ records: ['finding'] }); break;
        case 'scene': scene = 'right-door'; break;
        case 'release': if (held) { const h = held; held = undefined; commitFor(h); } break;
        case 'restart': claims = new Map(); waiters.clear(); lost.clear(); break;
        case 'fail-stage':
          if (held) {
            const h = held; held = undefined;
            if (flaws.showsFault) {
              replies.push({ to: h.sender, token: h.token, reply: { status: 'engine-fault', body: '' } });
              commits.push({ admits: { token: h.token, sender: h.sender, words: h.words }, records: ['run', 'end'] });
              claims = new Map();
              break;
            }
            // The head committed with the admission; the fault; opening finishes it from its admission.
            lost.add(h.token);
            commitFor(h);
            claims = new Map();
          }
          break;
      }
    }
    return { replies, commits };
  };
}

test('the reference meets every P8-L11 case', async () => {
  for (const c of cases) check(c, await reference()(c.steps));
});

const broken: readonly [string, Flaws][] = [
  ['X2: a resent token answered from the occasion or scene as it now stands', { answersFromNow: true }],
  ['a foreign token called a mismatch', { digestFirst: true }],
  ['a status naming the owner\'s request', { leaks: true }],
  ['a foreign token admitted after a restart, the claim checked in memory only', { claimsOnly: true }],
  ['a second worker for an early resend', { twoWorkers: true }],
  ['a resent submission judged again', { rejudges: true }],
  ['a failed next shown as engine-fault and finished twice', { showsFault: true }],
];

for (const [name, flaws] of broken) {
  test(`the oracle catches a broken copy: ${name}`, async () => {
    let caught = 0;
    for (const c of cases) if (audit(c, await reference(flaws)(c.steps)).length > 0) caught++;
    ok(caught > 0, `no case caught ${name}`);
  });
}
