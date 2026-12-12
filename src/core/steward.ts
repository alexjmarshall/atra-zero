// The steward's release and acknowledgement as requests: Part 8, section 5 (*What the steward's release and
// acknowledgement carry*, section 40), section 7 (*The steward's release*), section 9 (*The steward's notices*),
// ruling #22 (section 30) and ruling #76 (section 40).
//
// Both are operations the request desk serves (requests.ts), so the desk's checks come first and are not repeated
// here: the sender's credential, the generation of the request, its token against its claim (`token-foreign`,
// `token-mismatch`), and the exact resend, which gets its receipt's acknowledgement and writes nothing, even when
// the finding it released has been exhausted again since. Only the steward is served them (`crash:outbox-item`
// gives both operations to his party alone); anyone else's fresh request is refused to its caller by the desk,
// claiming, writing and answering nothing.
//
// What a fresh request commits is one commit through the request's own context (B20): its admission (the
// desk's), then either its *release granted* or *notice acknowledged* with its *operational* receipt naming that
// record, or its *refused* receipt alone. The checks run in section 5's order and the reply names every fault the
// first failing check finds, in path order (section 39), then stops:
// 1. the payload's schema (`crash:request:release`, `crash:request:acknowledgement`): `request-invalid` at each
//    path at fault;
// 2. the target: a release is refused `release-pending` at `/occasion` unless its occasion is exhausted (an
//    occasion the store doesn't know included); an acknowledgement `notice-unknown` at `/notice` unless the store
//    holds a *notice raised* at its `cause` whose notice has the same campaign, generation and cause. The whole
//    identity is matched, never the position alone. A notice already acknowledged is still known: acknowledged
//    again, by its own token, it gets its own record and receipt, which change nothing.
//
// The occasions and notices are the engine's live views of the store (occasions.ts, notices.ts), fed every durable
// commit by their owner; a handler reads them when it serves a fresh request, after its admission's checks. The
// acknowledgement the steward is sent is derived from the receipt alone (requests.ts, `acknowledgement`).
import type { Json } from './canonical.ts';
import type { Position } from './ledger.ts';
import type { Notices } from './notices.ts';
import type { Occasions } from './occasions.ts';
import { schemaFaults as faultsOf } from './refusal-paths.ts';
import { acknowledgement, type OperationHandler, type Step } from './requests.ts';
import type { SchemaSet } from './schema.ts';

/** Each path the schema refuses, in section 39's order: every request's one reading of them (refusal-paths.ts). */
export const schemaFaults = (schemas: SchemaSet, id: string, payload: unknown): readonly string[] => faultsOf(schemas, id, payload as Json);

/** One refusal as the receipt holds it and the steward is sent it: code, path, and what would let it stand. */
export interface Refusal {
  readonly code: 'request-invalid' | 'release-pending' | 'notice-unknown';
  readonly path: string;
  readonly stands_if: string;
}

/** What would let each refusal stand: section 19's table, word for word. */
const STANDS_IF: Readonly<Record<Refusal['code'], string>> = {
  'request-invalid': 'The payload corrected and submitted as a new item',
  'release-pending': "Waiting until that number's run has failed",
  'notice-unknown': 'An acknowledgement naming a notice he has been sent, by its whole identity, as a new item',
};

const RELEASE = 'urn:atra:zero:crash:request:release';
const ACKNOWLEDGEMENT = 'urn:atra:zero:crash:request:acknowledgement';

export interface StewardOperations {
  /** The schemas the payloads are checked against. */
  readonly schemas: SchemaSet;
  /** The engine's occasions, current to the last durable commit. */
  readonly occasions: () => Occasions;
  /** The engine's notices, current to the last durable commit. */
  readonly notices: () => Notices;
  /** The `written` time of the commit. */
  readonly written: () => string;
}

/** The two operations, by name, for the request desk's `operations`. */
export function stewardOperations(o: StewardOperations): ReadonlyMap<string, OperationHandler> {
  return new Map<string, OperationHandler>([
    ['release', releaseHandler(o)],
    ['acknowledgement', acknowledgementHandler(o)],
  ]);
}

const render = (receipt: Parameters<OperationHandler['render']>[0]): string => acknowledgement(receipt);

function releaseHandler(o: StewardOperations): OperationHandler {
  return {
    parties: ['steward'],
    // Judged at its turn: a release granted before it leaves the occasion exhausted no longer.
    async serve({ request, write }) {
      await write(() => {
        const faults = schemaFaults(o.schemas, RELEASE, request.payload);
        if (faults.length > 0) return refused(o, faults.map((path) => refusal('request-invalid', path)));
        const verdict = o.occasions().release(String(request.payload.occasion), request.token);
        if (verdict.as === 'refused') return refused(o, [refusal('release-pending', '/occasion')]);
        return { records: [verdict.record], settle: { answer: 'operational', ownRecords: true, reply: { done: 'granted' } }, written: o.written() };
      });
    },
    render,
  };
}

function acknowledgementHandler(o: StewardOperations): OperationHandler {
  return {
    parties: ['steward'],
    async serve({ request, write }) {
      await write(() => {
        const faults = schemaFaults(o.schemas, ACKNOWLEDGEMENT, request.payload);
        if (faults.length > 0) return refused(o, faults.map((path) => refusal('request-invalid', path)));
        const named = request.payload.notice as unknown as { campaign: string; generation: number; cause: Position };
        const record = o.notices().acknowledge(named, request.token);
        if (record === undefined) return refused(o, [refusal('notice-unknown', '/notice')]);
        return { records: [record], settle: { answer: 'operational', ownRecords: true, reply: { done: 'acknowledged' } }, written: o.written() };
      });
    },
    render,
  };
}

function refusal(code: Refusal['code'], path: string): Refusal {
  return { code, path, stands_if: STANDS_IF[code] };
}

/** The admission and the *refused* receipt, one commit with no batch and no other record (B20). */
function refused(o: StewardOperations, refusals: readonly Refusal[]): Step {
  return { settle: { answer: 'refused', reply: { refused: refusals as unknown as Json } }, written: o.written() };
}
