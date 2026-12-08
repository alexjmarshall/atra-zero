// M0.10c: independent A73 observation contract, Part 8 §10, B12/B21.
// No engine imports. A session is public only once the journal anchors its own
// receipt commit. The copy and the engine's observation of that commit wait too.
// The same requirement holds at recovery before seeding the desk.
import { deepStrictEqual, ok } from 'node:assert/strict';

export type Event = {
  readonly kind: 'session' | 'anchor' | 'observe' | 'seed' | 'copy' | 'first' | 'resend' | 'status';
  readonly commit: number;
  readonly anchor: number | null;
};

export function checkAnchorTrace(events: readonly Event[], commit: number, mode: 'cut' | 'live' | 'recovery'): void {
  const session = events.filter(e => e.kind === 'session');
  const anchors = events.filter(e => e.kind === 'anchor');
  const publications = events.filter(e => !['session','anchor'].includes(e.kind));
  if (mode === 'cut') {
    deepStrictEqual(session.map(e => [e.commit,e.anchor]), [[commit,null]], 'one durable unanchored session');
    deepStrictEqual(anchors, [], 'the cut precedes its anchor');
    deepStrictEqual(publications, [], 'no reply, status, observation or copy before anchor');
    return;
  }
  deepStrictEqual(session.map(e => [e.commit,e.anchor]), mode === 'live' ? [[commit,null]] : [], 'session written only in original life');
  deepStrictEqual(anchors.map(e => [e.commit,e.anchor]), [[commit,commit]], 'one observed durable anchor of the receipt');
  const at = events.findIndex(e => e.kind === 'anchor');
  if (mode === 'live') ok(events.findIndex(e => e.kind === 'session') < at, 'receipt durable before anchor');
  for (const e of publications) {
    deepStrictEqual([e.commit,e.anchor], [commit,commit], e.kind + ' names anchored receipt');
    ok(events.indexOf(e) > at, e.kind + ' after durable anchor');
  }
  const wanted = mode === 'live' ? ['copy','first','observe','resend','status'] : ['copy','resend','seed','status'];
  deepStrictEqual(publications.map(e => e.kind).sort(), wanted.sort(), 'each publication boundary exactly once');
}
