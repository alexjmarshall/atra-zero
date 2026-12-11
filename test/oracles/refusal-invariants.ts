// P7-I12, P7-I13; Part 7 §§5–7, Part 8 §§4–5, 7, 9.
// Independent observations. A refusal is not a step; book and operational state
// are deliberately distinct. No engine validator is used by this checker.
import { deepStrictEqual } from 'node:assert/strict';
import { InvariantFailure } from './book-invariants.ts';
import type { StoredCommit } from '../../src/core/ports/store.ts';

type Fields = Readonly<Record<string, unknown>>;
function demand(condition: unknown, id: string, detail: string): asserts condition {
  if (!condition) throw new InvariantFailure(id, detail);
}
function equal(a: unknown, b: unknown, id: string, detail: string): void {
  try { deepStrictEqual(a, b); } catch { throw new InvariantFailure(id, detail); }
}

export interface RefusalSnapshot {
  readonly commits: readonly StoredCommit[];
  // Every derived fiction view except the chain's position and refusal history,
  // including occasion/placement state. Independently bound by M1.24oh.
  readonly state: unknown;
}
export interface RefusalObligation {
  readonly token: string;
  readonly generation: number;
  readonly sender: Fields;
  readonly operation: string;
  readonly payload: unknown;
  readonly reply: unknown; // internal ledger reply (or narrator return)
  // For a narrator's refused call or post, the exact two payloads scripted by the case.
  // A refused preparer submission or malformed relay message writes no book entry.
  readonly book?: { readonly call: Fields; readonly refusal: Fields };
  // A fifth refused ordinal may end its run, but a completed failure's own empty
  // batch/notice is an independent obligation, never permission to commit the draft.
  readonly administrative?: readonly Fields[];
}
export interface RefusalObservation {
  readonly before: RefusalSnapshot;
  readonly after: RefusalSnapshot;
  readonly reply: unknown;
  readonly afterReplay: RefusalSnapshot;
  readonly replay: unknown;
}
function fields(value: unknown): Fields | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : undefined;
}
function exactStrings(value: unknown, required: readonly string[], optional: readonly string[] = []): boolean {
  const object = fields(value);
  return object !== undefined && required.every(k => Object.hasOwn(object, k) && typeof object[k] === 'string') &&
    Object.keys(object).every(k => (required.includes(k) || optional.includes(k)) && typeof object[k] === 'string');
}
/** Part 1 book:refusal and Part 6 preparer:refusals, independently read from the adopted text. */
function lawfulBookRefusal(value: unknown): boolean {
  return exactStrings(value, ['why', 'stands_if'], ['rule']);
}
function lawfulLedgerRefusal(value: unknown): boolean {
  const object = fields(value);
  return object !== undefined && Object.keys(object).length === 1 && Object.hasOwn(object, 'refused') &&
    Array.isArray(object.refused) && object.refused.length > 0 &&
    object.refused.every(item => exactStrings(item, ['code', 'path', 'stands_if']) &&
      /^[a-z]+(-[a-z]+)*(: [a-z]+(-[a-z]+)*)?$/.test(String(fields(item)?.code)));
}
function records(c: StoredCommit): Fields[] { return c.records.map(r => JSON.parse(r.text) as Fields); }

/** Check one actual refusal's held state and durable effect. A replay may be
 * separated by other valid requests, so only an immediate observed replay
 * belongs to the complete checkRefusal below. */
export function checkRefusalEffect(observed: Pick<RefusalObservation,'before'|'after'|'reply'>, expected: RefusalObligation): void {
  const { before, after, reply } = observed;
  const id = 'P7-I12';
  equal(after.commits.slice(0, before.commits.length), before.commits, id, 'refusal rewrites durable prefix');
  demand(after.commits.length === before.commits.length + 1, id, 'refusal is not one commit');
  const commit = after.commits.at(-1)!;
  const ledger = records(commit);
  const entries = commit.entries.map(e => JSON.parse(e.text) as Fields);
  const wire = expected.book === undefined && (expected.sender.party === 'relay' || expected.sender.party === 'steward')
    ? { token: expected.token, generation: expected.generation, answer: 'refused', refused: fields(expected.reply)?.refused }
    : expected.reply;
  equal(reply, wire, id, 'wrong refusal answer');
  equal(after.state, before.state, id, 'refusal changes world or occasion state');
  const first = before.commits.flatMap(c => c.entries).length + 1;
  if (expected.book === undefined) {
    demand(entries.length === 0, id, 'ledger-only refusal writes book entries');
  } else {
    demand(entries.length === 2, id, 'refusal batch is not exactly two entries');
    const [call, ret] = entries as [Fields, Fields];
    demand(call.kind === 'call' && ret.kind === 'return' && call.writer === 'narrator' &&
      ret.writer === 'engine', id, 'refusal batch is not call then return');
    demand(call.seq === first && ret.seq === first + 1 && call.batch === first && ret.batch === first &&
      call.request === expected.token && ret.request === undefined, id, 'refusal batch identity');
    equal(call.payload, expected.book.call, id, 'wrong refused call');
    equal(ret.payload, expected.book.refusal, id, 'wrong refused return');
    const payload = fields(ret.payload);
    demand(payload?.part === 'refused' && lawfulBookRefusal(payload.refused) &&
      fields(payload.fields) !== undefined && Object.keys(fields(payload.fields)!).length === 0,
      id, 'book refusal shape (why, stands_if, optional rule and empty fields)');
  }
  const admissions = ledger.filter(x => x.kind === 'admission'), receipts = ledger.filter(x => x.kind === 'receipt');
  demand(admissions.length === 1 && receipts.length === 1, id, 'admission and receipt must be atomic');
  const admission = admissions[0]!, receipt = receipts[0]!;
  demand(admission.token === expected.token && receipt.token === expected.token &&
    admission.generation === expected.generation && receipt.generation === expected.generation, id, 'wrong receipt identity');
  equal(admission.sender, expected.sender, id, 'wrong authenticated sender');
  equal(admission.operation, expected.operation, id, 'wrong admitted operation');
  equal(admission.request, expected.payload, id, 'wrong admitted payload');
  if (expected.book === undefined) {
    demand(receipt.answer === 'refused', id, 'ledger-only refusal not a refused receipt');
    demand(lawfulLedgerRefusal(receipt.reply), id, 'ledger refusal shape (nonempty refused list of code, path, stands_if)');
    equal(receipt.reply, expected.reply, id, 'wrong durable refusal');
    demand(receipt.batches === undefined, id, 'ledger-only refusal claims a batch');
  } else {
    demand(receipt.answer === 'wrote', id, 'book refusal not a wrote receipt');
    equal(receipt.batches, [first], id, 'receipt names wrong refusal batch');
  }
  equal(ledger.filter(x => x.kind !== 'admission' && x.kind !== 'receipt'), expected.administrative ?? [], id, 'unexpected ledger effect');
}

export function checkRefusal(observed: RefusalObservation, expected: RefusalObligation): void {
  checkRefusalEffect(observed, expected);
  const id = 'P7-I12';
  equal(observed.replay, observed.reply, id, 'same token changes refusal');
  equal(observed.afterReplay, observed.after, id, 'same token writes or changes state again');
}

export interface IngressObservation {
  readonly admitted: boolean;
  readonly before: unknown;
  readonly after: unknown;
  readonly reply?: unknown;
}
export function checkRejectedIngress(observed: IngressObservation): void {
  demand(!observed.admitted, 'P7-I13', 'play admitted conformance input');
  equal(observed.after, observed.before, 'P7-I13', 'rejected play ingress changed state');
}
/** Mutations at every object/array depth of a legitimate JSON payload.
 * Case builders pass the actual route's input, not a guessed universal schema.
 * The inserted field is the published conformance table's name, never prose. */
export function forcingMutations(payload: unknown): unknown[] {
  const out: unknown[] = [];
  function walk(value: unknown, path: readonly (string | number)[]): void {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach((x, n) => walk(x, [...path, n])); return; }
    const clone = structuredClone(payload);
    let target = clone as Record<string | number, unknown>;
    for (const k of path) target = target[k] as Record<string | number, unknown>;
    target.forcing = { draws: [{ key: ['z1', 'account'], number: 0 }] };
    out.push(clone);
    for (const [k, v] of Object.entries(value)) walk(v, [...path, k]);
  }
  walk(payload, []);
  return out;
}

/** Conservative source-boundary inventory for M1, before a packaged play build exists.
 * Every non-conformance source is checked, not merely a single chosen entry point.
 * Import specifiers are independently parsed by the test harness; final build contents
 * and real entry-point exports must still be checked when the play release is assembled.
 */
export function checkPlaySourceSeparation(imports: Readonly<Record<string, readonly string[]>>): void {
  for (const [file, specifiers] of Object.entries(imports)) {
    if (file.replaceAll('\\', '/').startsWith('conformance/')) continue;
    for (const specifier of specifiers) {
      const parts = specifier.replaceAll('\\', '/').split('/');
      const path = file.replaceAll('\\', '/').split('/').slice(0, -1);
      for (const part of parts) {
        if (part === '..') path.pop();
        else if (part !== '.') path.push(part);
      }
      demand(!parts.includes('conformance') && path[0] !== 'conformance', 'P7-I13',
        `play source ${file} includes conformance dependency ${specifier}`);
    }
  }
}

export function checkNotInBookRemedy(text: unknown): string {
  // Part 8 §19 requires both the reference repair and submission as a fresh
  // item. The public words may vary. Check the two instructions independently
  // of the reply that the engine happened to persist and replay.
  if (typeof text !== 'string') throw new InvariantFailure('P7-I12', 'missing correction remedy');
  const words = text.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  const heldReferences = /\b(?:in|held by) (?:the )?book\b/.test(words) ||
    /\bthe book (?:already )?(?:holds|contains)\b/.test(words) ||
    /\b(?:existing|recorded) (?:entries|records|references)\b/.test(words);
  const freshItem = /\b(?:fresh|new) (?:outbox )?(?:item|request|token)\b/.test(words);
  const wrongInstruction = /\b(?:absent|missing|not) (?:from|in) (?:the )?book\b/.test(words) ||
    /\b(?:without|avoid|no) (?:a )?(?:fresh|new) (?:outbox )?(?:item|request|token)\b/.test(words) ||
    /\b(?:as|using|with|resend|reuse) (?:the )?(?:same|old|original) (?:item|request|token)\b/.test(words);
  if (!heldReferences || !freshItem || wrongInstruction) {
    throw new InvariantFailure('P7-I12', 'correction remedy must name held references and a fresh item');
  }
  return text;
}


// Part 8 §19: both repair and fresh submission matter. Bounded semantic
// control for short English remedies, not general language equivalence.
export function checkRequestInvalidRemedy(text: unknown): string {
  if (typeof text !== 'string') throw new InvariantFailure('P7-I12', 'missing schema remedy');
  const words = text.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  const repair = /\b(?:correct(?:ed|ing)?|mend(?:ed|ing)?|fix(?:ed|ing)?|repair(?:ed|ing)?|valid|well formed)\b/.test(words)
    || /\b(?:meet(?:s|ing)?|conform(?:s|ing)?) (?:to )?(?:its|the) schema\b/.test(words);
  const fresh = /\b(?:fresh|new) (?:outbox )?(?:item|request|token|submission)\b/.test(words);
  const opposite = /\b(?:without|no need to|do not|don t|never|not) (?:a )?(?:correct(?:ed|ing)?|mend(?:ed|ing)?|fix(?:ed|ing)?|repair(?:ed|ing)?|valid|fresh|new)\b/.test(words)
    || /\b(?:with|using|reuse|keep|retain|under) (?:the |its )?(?:same|old|original) (?:outbox )?(?:item|request|token)\b/.test(words)
    || /\b(?:invalid|malformed|unchanged) (?:payload|request|correction|message|fields)\b/.test(words) && !/\b(?:correct|mend|fix|repair) (?:the |its )?(?:invalid|malformed|unchanged)\b/.test(words);
  if (!repair || !fresh || opposite) throw new InvariantFailure('P7-I12', 'schema remedy must require repair and a fresh item');
  return text;
}

// Part 8 §19: bounded checks of the two distinct target remedies, not a
// prescription of the exact prose. Target identity and status are checked
// separately by the independent physical history.
export function checkStewardTargetRemedy(code:'release-pending'|'notice-unknown',text:unknown):string {
  if(typeof text!=='string')throw new InvariantFailure('P7-I12','missing steward target remedy');
  const words=text.toLowerCase().replace(/[^a-z]+/g,' ').trim();
  const reuse=/\b(?:reuse|keep|retain|using|with|under) (?:the |its )?(?:same|old|original) (?:token|item|request)\b/.test(words);
  const wait=/\b(?:wait(?:ing)? until|only after|after)\b/.test(words);
  const failed=/\b(?:run|number|attempt)\b.*\b(?:failed|fails|failure)\b/.test(words);
  const premature=/\b(?:before|without waiting|do not wait|don t wait|never wait|not failed|has not failed)\b/.test(words);
  const sent=/\b(?:sent|received|delivered)\b/.test(words)&&/\bnotice\b/.test(words);
  const identity=/\b(?:whole|full|complete|entire) identity\b/.test(words)||
    ['campaign','generation','cause'].every(k=>words.split(' ').includes(k));
  const fresh=/\b(?:new|fresh) (?:outbox )?(?:item|token|request|acknowledgement|submission)\b/.test(words);
  const wrong=/\b(?:not sent|never sent|unsent|not received|without|position alone|position only)\b/.test(words);
  if(code==='release-pending'?(!wait||!failed||premature):(!sent||!identity||!fresh||reuse||wrong))
    throw new InvariantFailure('P7-I12','steward target remedy does not describe the lawful next action');
  return text;
}
