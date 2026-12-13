// Synthetic controls for the numbering oracle only, not a substitute for an
// actual M1.12 binding or M1.18od's full restore/journal checks.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { auditNumbering, numberingSchedule, type NumberingOutcome } from './session-numbering-vectors.ts';
import { genesis, type Commit } from './opening-damage-vectors.ts';
import { framed } from './restore-vectors.ts';

function reference(): NumberingOutcome {
  let book: Commit[] = [];
  let generation = 1;
  let chosen: NumberingOutcome['chosen'] | undefined;
  const snapshots: Commit[][] = [];
  for (const action of numberingSchedule) {
    const commit = book.length + 1;
    if (action.do === 'session') {
      const seq = book.flatMap(c => c.entries).length + 1;
      const { token, players } = action.request;
      book.push({ commit, entries: [{ seq, batch: seq, prev: '0'.repeat(64), kind: 'world', request: token, payload: { what: 'session', fields: { session: seq, players } } }], records: [
        { kind: 'admission', position: { commit, at: seq, n: 0 }, operation: 'session', generation, token, request: { players } },
        { kind: 'receipt', position: { commit, at: seq, n: 1 }, generation, token, answer: 'wrote', batches: [seq] },
      ] });
      const identity = framed('copy', generation, genesis, book);
      if (!chosen) chosen = { identity, generation, position: commit, commits: [...book] };
      book.push({ commit: commit + 1, entries: [], records: [{ kind: 'copy', position: { commit: commit + 1, at: seq, n: 0 }, copy: identity, generation, holds: { commit, at: seq, n: 1 } }] });
    } else if (action.do === 'restore-first-copy') {
      generation++;
      book = [...chosen!.commits, { commit: chosen!.position + 1, entries: [], records: [{ kind: 'generation', position: { commit: chosen!.position + 1, at: 1, n: 0 }, generation, copy: chosen!.identity }] }];
    } else {
      book.push({ commit, entries: [], records: [{ kind: 'opening', position: { commit, at: book.flatMap(c => c.entries).length, n: 0 }, generation }] });
    }
    snapshots.push([...book]);
  }
  return { genesis, chosen: chosen!, snapshots };
}
test('session numbering follows the restored book through both restarts', () => deepStrictEqual(auditNumbering(reference()), []));
test('session numbering oracle rejects global numbering, a retained discarded session, false restore generation and wrong copy', () => {
  const good = reference();
  const badNumber: NumberingOutcome = { ...good, snapshots: good.snapshots.map((s, i) => i < 4 ? s : s.map(c => ({ ...c, entries: c.entries.map(e => e.request === 'numbering-restored-session-03' ? { ...e, payload: { what: 'session', fields: { session: 3, players: ['barbara'] } } } : e) }))) };
  const retained: NumberingOutcome = { ...good, snapshots: good.snapshots.map((s, i) => i === 3 ? good.snapshots[2]! : s) };
  const wrongGen: NumberingOutcome = { ...good, snapshots: good.snapshots.map(s => s.map(c => ({ ...c, records: c.records.map(r => r.kind === 'generation' ? { ...r, generation: 1 } : r) }))) };
  const wrongCopy: NumberingOutcome = { ...good, chosen: { ...good.chosen, identity: '0'.repeat(64) } };
  for (const bad of [badNumber, retained, wrongGen, wrongCopy]) ok(auditNumbering(bad).length > 0);
});
