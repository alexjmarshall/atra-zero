// A small reference of one sender's outbox, its transport and the writer, emitting the chronological trace of
// request-trace.ts. It models only what Part 8, sections 5 and 6 ask, for outbox.test.ts and
// steward-outbox.test.ts to show that their oracles accept a lawful recovery at every cut; the engine binds to
// the oracles, never to this.
import type { Answer, DeviceItem, Event, Rec, Sender } from './request-trace.ts';
import type { Fault } from './outbox-vectors.ts';

export interface RefItem {
  readonly token: string;
  readonly operation: string;
  readonly payload: string;
  /** Judged once, when the writer first takes it: what its commit owns, its answer, and commits that follow it. */
  readonly judge: () => { readonly owned: readonly Rec[]; readonly reply: Answer; readonly after?: (receiptId: string) => readonly (readonly Rec[])[] };
  /** Whom the engine sends it to once durable, besides its sender. */
  readonly deliverTo?: readonly string[];
}

export interface RefRun {
  readonly trace: Event[];
  readonly outbox: DeviceItem[];
  /** Called between items and at the end: lets a caller add its own events (a notice, a run). */
}

export function simulate(
  sender: Sender,
  items: readonly RefItem[],
  faults: readonly { readonly item: number; readonly fault: Fault }[],
  hooks: { readonly beforeItem?: (i: number, trace: Event[]) => void; readonly onRestart?: (trace: Event[]) => void; readonly resendAfterRestart?: boolean } = {},
): RefRun {
  const trace: Event[] = [];
  const outbox: DeviceItem[] = items.map((it, i) => ({ seq: i + 1, token: it.token, operation: it.operation, payload: it.payload, state: 'queued' }));
  const receipts = new Map<string, Answer>();
  const admitted = new Set<string>();

  const take = (it: RefItem, die = false): Answer | undefined => {
    const held = receipts.get(it.token);
    if (held) return held;
    if (die) return undefined;
    const { owned, reply, after } = it.judge();
    const id = `receipt:${it.token}`;
    trace.push({ e: 'commit', records: [
      { r: 'admission', token: it.token, sender, operation: it.operation, payload: it.payload },
      ...owned,
      { r: 'receipt', id, token: it.token, reply, names: owned.filter((o) => (reply.answer === 'operational' || o.r === 'entry') && !(o.r === 'entry' && o.batch !== undefined)).map((o) => (o as { id: string }).id) },
    ] });
    admitted.add(it.token);
    receipts.set(it.token, reply);
    for (const records of after?.(id) ?? []) trace.push({ e: 'commit', records });
    if (reply.answer !== 'refused') for (const to of it.deliverTo ?? []) trace.push({ e: 'deliver', token: it.token, to });
    return reply;
  };
  const question = (it: RefItem): Answer | undefined => {
    const reply = receipts.get(it.token);
    trace.push(reply
      ? { e: 'question', from: sender, token: it.token, answer: 'answered', receiptId: `receipt:${it.token}`, reply }
      : { e: 'question', from: sender, token: it.token, answer: admitted.has(it.token) ? 'open' : 'unknown' });
    return reply;
  };
  const restart = () => hooks.onRestart?.(trace);

  items.forEach((it, i) => {
    hooks.beforeItem?.(i, trace);
    const fault = faults.find((f) => f.item === i)?.fault;
    const send = () => trace.push({ e: 'send', from: sender, token: it.token, operation: it.operation, payload: it.payload });
    const reply = (r: Answer, lost = false) => trace.push({ e: 'reply', to: sender, token: it.token, receiptId: `receipt:${it.token}`, reply: r, ...(lost ? { lost } : {}) });
    outbox[i] = { ...outbox[i]!, state: 'pending' };
    let r: Answer;
    switch (fault) {
      case 'table-after-durable': restart(); question(it); send(); r = take(it)!; reply(r); break;
      case 'table-after-send': send(); r = take(it)!; reply(r, true); restart(); question(it); break;
      case 'relay-holding': send(); restart(); question(it); send(); r = take(it)!; reply(r); break;
      case 'engine-before-durable': send(); take(it, true); restart(); question(it); send(); r = take(it)!; reply(r); break;
      case 'engine-before-reply':
        send(); r = take(it)!; restart();
        if (hooks.resendAfterRestart) { send(); reply(take(it)!); } else question(it);
        break;
      case 'reply-lost': send(); r = take(it)!; reply(r, true); send(); r = take(it)!; reply(r); break;
      case 'table-before-final': send(); r = take(it)!; reply(r); restart(); question(it); break;
      case 'racing-resends': send(); send(); send(); r = take(it)!; reply(r); reply(take(it)!); reply(take(it)!); break;
      default: send(); r = take(it)!; reply(r);
    }
    const state = r.answer === 'refused' ? 'refused' : 'taken';
    trace.push({ e: 'final', token: it.token, state, receiptId: `receipt:${it.token}`, receipt: r });
    outbox[i] = { ...outbox[i]!, state, receiptId: `receipt:${it.token}`, receipt: r };
  });
  return { trace, outbox };
}
