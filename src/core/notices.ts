// The steward's notices: Part 8, section 9 (*The steward's notices*), section 7 (*Notices*), and the designer's
// ruling #22 (section 30: a notice may be acknowledged more than once, each valid request with its own token
// getting its own record and receipt; an acknowledgement only stops the notice being sent).
//
// A notice is raised by a ledger record committed with its cause (occasions.ts raises the preparer's, the
// opening its dropped tails), and nothing is sent before that commit is durable: `observe` reads only commits the
// store reports durable, as the waits and the occasions do. Once raised, a notice is sent at once, again whenever
// the steward's client reconnects, and every minute while it is unacknowledged, never waiting for an opening: an
// opening builds the notices again from the store (`from`), and every one unacknowledged is due at once.
//
// What this module decides is returned as drafts for the writer's commit; it writes nothing. Left to others:
// *book-damaged*, which is no ledger record and is sent from outside the store at each refused attempt
// (opening.ts); *copy-failed*'s cause (section 10); and how the steward's request names the notice it
// acknowledges on the wire, which the caller resolves to the raising record's position.
import { canonicalJson } from './canonical.ts';
import type { Notice, Position, RecordDraft } from './ledger.ts';
import type { DurableCommit } from './waits.ts';

/** An unacknowledged notice is sent again this often (*judgment*). */
export const NOTICE_RESEND_MS = 60_000;

/** A notice as it is sent: the notice itself, whose `cause` is the position of the record that raised it. */
export interface Raised {
  readonly notice: Notice;
  /** The raising record's position: what an acknowledgement names (`raised`). */
  readonly position: Position;
}

interface Kept extends Raised {
  acknowledged: boolean;
}

/**
 * A notice's identity: its campaign, generation and the position of the record that raised it (section 9). Two
 * sendings with one identity are plainly one notice; a finding exhausted after its second failure and again after
 * its third is two (section 7).
 */
export function noticeIdentity(notice: Notice): string {
  return canonicalJson([notice.campaign, notice.generation, { ...notice.cause }]);
}

export class Notices {
  readonly #kept = new Map<string, Kept>();
  /** When each unacknowledged notice is next due to be sent, by its raising record: the transport's, never durable. */
  readonly #sendAt = new Map<string, number>();

  static from(commits: Iterable<DurableCommit>): Notices {
    const n = new Notices();
    for (const c of commits) n.observe(c);
    return n;
  }

  observe(c: DurableCommit): void {
    for (const { text } of c.records) {
      const r = JSON.parse(text) as RecordDraft & { position: Position };
      if (r.kind === 'notice raised') {
        const position = { commit: r.position.commit, at: r.position.at, n: r.position.n };
        this.#kept.set(placeKey(position), { notice: r.notice, position, acknowledged: false });
      } else if (r.kind === 'notice acknowledged') {
        const kept = this.#kept.get(placeKey(r.raised));
        if (kept === undefined) throw new RangeError(`a notice acknowledged that was never raised: ${placeKey(r.raised)}`);
        kept.acknowledged = true;
        this.#sendAt.delete(placeKey(r.raised));
      }
    }
  }

  /** The notice the record at `raised` raised, if any, and whether it has been acknowledged. */
  get(raised: Position): (Raised & { readonly acknowledged: boolean }) | undefined {
    const k = this.#kept.get(placeKey(raised));
    return k === undefined ? undefined : { notice: k.notice, position: k.position, acknowledged: k.acknowledged };
  }

  /** The notices not yet acknowledged, in the order they were raised. */
  unacknowledged(): Raised[] {
    return [...this.#kept.values()].filter((k) => !k.acknowledged).map(({ notice, position }) => ({ notice, position }));
  }

  /**
   * The unacknowledged notices due to be sent at `now`; marks them sent. A notice is due as soon as its raising
   * commit is durable, then a minute after its last sending; a call before that (an early wake, a clock stepped
   * back) finds it not due and changes nothing.
   */
  due(now: number): Raised[] {
    const due: Raised[] = [];
    for (const [key, k] of this.#kept) {
      if (k.acknowledged) continue;
      const next = this.#sendAt.get(key);
      if (next === undefined || now >= next) { due.push({ notice: k.notice, position: k.position }); this.#sendAt.set(key, now + NOTICE_RESEND_MS); }
    }
    return due;
  }

  /** The steward's client reconnected: every unacknowledged notice, in the order raised, is due again at once. */
  reconnected(): Raised[] {
    for (const [key, k] of this.#kept) if (!k.acknowledged) this.#sendAt.delete(key);
    return this.unacknowledged();
  }

  /**
   * What the steward's acknowledgement naming `named`, with his token, commits with his request's admission and its
   * *operational* receipt (*acknowledged*): its own *notice acknowledged* record, whether or not the notice was
   * acknowledged before (ruling #22). After the first it changes nothing; it never resolves the notice's cause or
   * authorises a run (section 7's release does that). Undefined, to be refused `notice-unknown`, unless a notice
   * raised at `named.cause` has the same campaign, generation and cause: the whole identity, never the position
   * alone (section 5, ruling #76). The request's own generation is not the notice's and is not asked here: a fresh
   * request may acknowledge a notice of an earlier generation the store holds. A resend of his token is answered
   * from its receipt before this is asked, and writes nothing.
   */
  acknowledge(named: { readonly campaign: string; readonly generation: number; readonly cause: Position }, token: string): RecordDraft | undefined {
    const k = this.#kept.get(placeKey(named.cause));
    if (k === undefined) return undefined;
    const n = k.notice;
    if (n.campaign !== named.campaign || n.generation !== named.generation || !('commit' in n.cause) || placeKey(n.cause) !== placeKey(named.cause)) return undefined;
    return { kind: 'notice acknowledged', raised: k.position, token };
  }
}

function placeKey(p: Position): string {
  return `${p.commit}:${p.at}:${p.n}`;
}
