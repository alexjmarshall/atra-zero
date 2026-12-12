// M1.4oa: the request ledger's vectors (test/vectors/ledger/ledger.json, written by make_ledger.py from
// Part 8 at its pinned revision and folded there by the specification's own checker) run against the
// engine's fold (src/core/ledger-fold.ts). The fold must take every commit of each lawful log, take every
// commit before `refused.commit` of each unlawful one, and refuse that commit for `refused.rule` or one of
// `refused.also`, named through the written map below from the fold's own rule names.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import canonicalize from 'canonicalize';
import { LedgerFold, type Rule } from '../../src/core/ledger-fold.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

interface Commit { readonly commit: number; readonly entries: readonly { readonly seq: number }[]; readonly records: readonly unknown[] }
interface Case {
  readonly name: string;
  readonly commits: readonly Commit[];
  readonly refused?: { readonly commit: number; readonly rule: string; readonly also: readonly string[] };
}
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const vectors = read('../vectors/ledger/ledger.json') as {
  readonly rules: Readonly<Record<string, { readonly rule: string; readonly part: string; readonly checker: boolean }>>;
  readonly cases: readonly Case[];
};
const schemas = new SchemaSet(read('../../schemas/spec.json') as SchemaBundle);

/**
 * Each vector rule, by its id, and the fold's rules that name it. Where the vector's text is the fold's own
 * name, the map says so; four differ:
 * - `commit-order` (Part 8, section 9: *commit numbers increasing*): the fold names a commit numbered
 *   other than the next, of which a repeated number is one.
 * - `release-nothing` (section 28): the fold names a release reaching an event whose batch the book doesn't
 *   hold durably, which is how a candidate that doesn't exist shows to it.
 * - `notice-cause` (section 9: a notice's `cause` is its own record's position): the fold names a notice not
 *   naming the record that raised it.
 * - `run-again` (section 7) has no name of its own in the fold. No log refuses for it alone: each that
 *   names it (in `also`) names beside it the run's number, a run still running, or a closed occasion, which
 *   the fold names.
 */
const MAP: Readonly<Record<string, readonly Rule[]>> = {
  'commit-order': ['commit numbers not consecutive'],
  'book-gap': ['a gap in the book'],
  'record-schema': ["a record breaking its kind's schema"],
  'record-position': ["a record out of its commit's place"],
  'opening-alone': ['an opening commit holding more than the opening'],
  'batch-unadmitted': ['a batch carrying a token never admitted'],
  'batch-answered': ['a batch written for an answered request'],
  'message-headless': ['a message admitted with neither its batch nor its refusal'],
  'message-refused-apart': ['a message refused apart from its admission'],
  'message-refused-batch': ['a message refused in a commit holding a batch'],
  'admission-twice': ['a second admission for one token'],
  'admission-generation': ['an admission of another generation'],
  'admission-digest': ["an admission whose digest isn't its request's"],
  'receipt-unadmitted': ['a receipt with no admission'],
  'receipt-twice': ['a second receipt for one token'],
  'receipt-generation': ['a receipt of another generation than its admission'],
  'receipt-batches': ['a receipt not naming exactly the batches that carry its token'],
  'submission-run': ['a submission admitted for a run not running'],
  'submission-generation': ['a submission admitted for a run of an earlier generation'],
  'fifth-refusal': ["a fifth refusal without its run's failure in its commit"],
  'next-owner': ["a next's stage owned by no next"],
  'next-refused-late': ['a next refused after its head'],
  'next-second-head': ['a second head for one next'],
  'next-headless': ['a next admitted without its head'],
  'next-no-head': ['a next ended without its own accepted head before it'],
  'next-no-receipt': ["a next's last batch without its receipt"],
  'next-answered-apart': ["a next answered outside its last batch's commit"],
  'next-wait-open': ["a request answered before its wait's settlement was committed"],
  'wait-unadmitted': ['a wait opened with no admission'],
  'wait-twice': ['a wait opened twice for one token'],
  'wait-settled': ["a wait settled that wasn't open"],
  'wait-finding': ["a wait settled found outside its finding's commit"],
  'wait-left': ['a finding leaving a wait on its occasion open'],
  'glance-unanswered': ['a glance settled without its receipt in its commit'],
  'glance-apart': ["a glance answered outside its wait's settlement"],
  'glance-other': ["a glance's answer given to another request"],
  'glance-step': ["a waiting receipt naming another step than its wait's"],
  'glance-finding': ["a found receipt naming other than its finding's entries"],
  'run-life': ['a run started outside the current generation and life'],
  'run-closed': ['a run started for a closed occasion'],
  'run-number': ["a run numbered other than its occasion's failures plus one"],
  'run-running': ['a run started while another of its occasion runs'],
  'run-again': [],
  'run-cutoff': ['a rerun with another packet cutoff'],
  'run-ended': ["a run ended that wasn't running"],
  'run-interrupted': ['a run interrupted outside an opening, or in its own life'],
  'run-committed': ["a committed run without its batch, its submission's admission and receipt and its close in one commit"],
  'second-failure': ['a second failure without its empty commit, close and notice in one commit'],
  'exhausted-notice': ['a finding exhausted without its notice in the same commit'],
  'notice-kind': ["an exhausted finding's notice for an occasion that is no finding"],
  'close-twice': ['an occasion closed twice'],
  'close-uncommitted': ['a close with no committed run in its commit'],
  'close-unjustified': ['an empty close with no failures to justify it'],
  'grant-unadmitted': ['a release with no admission'],
  'grant-early': ['a release granted for an occasion not exhausted, or with a number authorised'],
  'grant-second': ['a second release granted while one is unused'],
  'grant-none': ['a run started on no release of its occasion'],
  'grant-unused': ["a number's first run not using its release in its commit"],
  'grant-changed': ["a rerun naming another grant than its number's"],
  'grant-reused': ['a release used again by a rerun'],
  'use-none': ['a release used that was never granted'],
  'use-twice': ['a release used twice'],
  'use-apart': ["a release used outside its run's start"],
  'release-frontier': ["a release not starting at the reader's frontier"],
  'release-still': ['a release not moving the frontier'],
  'release-withheld': ['a withheld event outside its interval'],
  'release-nothing': ["a release of an event whose batch isn't durable"],
  'notice-unraised': ['a notice acknowledged that was never raised'],
  'opening-runs': ["an opening leaving an earlier life's run running"],
  'opening-notices': ["an opening's notices not one for each of its tails"],
  'opening-order': ["an opening's records out of order"],
  'notice-cause': ['a notice not naming the record that raised it'],
  'tail-twice': ['a dropped tail recorded twice'],
  'opening-life': ['an opening not beginning a new life'],
  'opening-generation': ["an opening in another generation than the store's"],
  'generation-order': ['a generation not greater than the one before'],
  'copy-generation': ['a copy recorded in another generation'],
  'copy-order': ["a copy recorded in or before its session's opening's commit"],
  'copy-source': ["a copy holding no session's opening of its generation"],
  'copy-session-batch': ["a copy holding a session's opening that isn't one commit of its admission, receipt and one session entry"],
  'copy-position': ["a copy naming another session than its receipt's batch"],
};

/** A vector commit as the store holds it: each entry and record as canonical JSON text. */
const stored = (c: Commit): StoredCommit => ({
  commit: c.commit,
  row: { text: '{}' },
  entries: c.entries.map((e) => ({ seq: e.seq, text: canonicalize(e) ?? '' })),
  records: c.records.map((r) => ({ text: canonicalize(r) ?? '' })),
});

test('the map names every rule the vectors use, and only fold rules', () => {
  deepStrictEqual(Object.keys(MAP).sort(), Object.keys(vectors.rules).sort());
  // Where the map isn't the vector's own text, the header above says why.
  const differ = Object.entries(MAP).filter(([id, rules]) => !rules.includes(vectors.rules[id]!.rule as Rule)).map(([id]) => id);
  deepStrictEqual(differ.sort(), ['commit-order', 'notice-cause', 'release-nothing', 'run-again']);
});

test('the fold takes every lawful log whole, and refuses each unlawful one at its commit for its rule', () => {
  ok(vectors.cases.some((c) => !c.refused) && vectors.cases.some((c) => c.refused));
  // S2: the three malformed desk commits must be refused at commit 2, before a later refusal or copy.
  // M1.F1.3o is a transitional oracle: accept the pinned verdict only until M1.F1.3 is integrated.
  // M1.F1.5 must remove that older alternative. Keep the exact rule and commit paired; no other case changes.
  const earlier: Readonly<Record<string, { readonly commit: number; readonly rule: string }>> = {
    'a message written, then refused in a later commit': { commit: 2, rule: "a desk request's batch without its receipt in its commit" },
    'a copy holding a session receipt committed apart from its entry': { commit: 2, rule: "a desk request's batch without its receipt in its commit" },
    'a copy holding a session batch with a second entry': { commit: 2, rule: "a desk request's batch that isn't its own entry" },
  };
  cases: for (const c of vectors.cases) {
    const fold = new LedgerFold(schemas);
    const take = c.refused ? c.refused.commit - 1 : c.commits.length;
    for (const commit of c.commits.slice(0, take)) {
      const expected = earlier[c.name];
      const atEarlier = expected !== undefined && commit.commit === expected.commit;
      const before = atEarlier ? JSON.stringify([...fold.state.requests.keys()]) : undefined;
      const faults = fold.take(stored(commit));
      if (atEarlier && faults.length > 0) {
        ok(faults.some((fault) => String(fault.rule) === expected.rule), `${c.name}: commit ${commit.commit} refused for ${JSON.stringify(faults.map((fault) => fault.rule))}, wanted ${expected.rule}`);
        deepStrictEqual(JSON.stringify([...fold.state.requests.keys()]), before, `${c.name}: a refused commit changes nothing`);
        continue cases;
      }
      deepStrictEqual(faults, [], `${c.name}: commit ${commit.commit} must be taken`);
    }
    if (!c.refused) continue;
    const before = JSON.stringify([...fold.state.requests.keys()]);
    const named = new Set(fold.take(stored(c.commits[take]!)).map((f) => f.rule));
    const allowed = [c.refused.rule, ...c.refused.also].flatMap((id) => MAP[id] ?? []);
    ok(allowed.some((r) => named.has(r)), `${c.name}: commit ${c.refused.commit} refused for ${JSON.stringify([...named])}, wanted one of ${JSON.stringify(allowed)}`);
    deepStrictEqual(JSON.stringify([...fold.state.requests.keys()]), before, `${c.name}: a refused commit changes nothing`);
  }
});
