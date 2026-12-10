// M1.24G1 WIP source integrity only. This does not certify any scenario.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (name: string) => readFileSync(new URL('../census/m1/' + name, import.meta.url), 'utf8');
const blob = (text: string) => {
  const bytes = Buffer.from(text, 'utf8');
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
};
type Run = { milestone: string };
type Row = { id: string; mechanism: { due: string } | null; run?: Run; members?: Record<string, Run> };
function project(rows: Row[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of rows) {
    assert(!seen.has(row.id), 'duplicate manifest row: ' + row.id);
    seen.add(row.id);
    if (row.members) {
      for (const [key, run] of Object.entries(row.members)) {
        if (run.milestone === 'M1') out.push(row.id + '/' + key);
      }
    } else if (row.run?.milestone === 'M1' || row.mechanism?.due === 'M1') out.push(row.id);
  }
  assert.equal(new Set(out).size, out.length);
  return out.sort();
}
function ownRows(csv: string): string[] {
  const records = csv.trimEnd().split('\n').map(line => {
    const cells = [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m => m[1].replace(/""/g, '"'));
    assert.equal(cells.length, 9, 'malformed S176 row');
    assert.equal(cells.map(cell => '"' + cell.replace(/"/g, '""') + '"').join(','), line);
    return cells;
  });
  assert.deepEqual(records.shift(), ['id','zero','home','proves','owner','assertion','refusals','p05','note']);
  const ids = records.filter(cells => cells[2] === 'own').map(cells => 'S157:' + cells[0]).sort();
  assert.equal(new Set(ids).size, ids.length);
  return ids;
}
const manifest = read('source-manifest.json');
const index = read('source-index.json');
const map = read('source-s176.csv');
const p8 = read('source-part8-excerpt.md');
const intake = JSON.parse(read('intake.json')) as {
  manifestProjection: { id: string }[];
  s176Own: { id: string }[];
  namedPart8Cases: { id: string }[];
  laterFamilyMembers: { id: string }[];
};
const rows = (JSON.parse(manifest) as { rows: Row[] }).rows;
const indexed = (JSON.parse(index) as { checks: { id: string }[] }).checks;
const namedCases = (text: string) => [...text.matchAll(/^\| (P8-L\d+) \|/gm)].map(m => m[1]);
test('M1 census source intake is tied to pinned manifest, typed index and S176 bytes', () => {
  assert.equal(blob(manifest), '3651f576354188f931f2ee83665e69557dacca90');
  assert.equal(blob(index), 'd8071cf9e85c8c838b31d88802e1d10ff2cd0fe8');
  assert.equal(blob(map), '4310ef9afe7198b8bbc22932e689bcef3e5544ef');
  assert.equal(indexed.length, 223);
  assert.deepEqual(rows.map(r => r.id).sort(), indexed.map(r => r.id).sort());
  assert.equal(project(rows).length, 127);
  assert.deepEqual(project(rows), intake.manifestProjection.map(r => r.id).sort());
  assert.equal(ownRows(map).length, 208);
  assert.deepEqual(ownRows(map), intake.s176Own.map(r => r.id).sort());
  assert.deepEqual(namedCases(p8), Array.from({length:13}, (_,i) => 'P8-L' + (i+1)));
  assert.deepEqual(namedCases(p8), intake.namedPart8Cases.map(r => r.id));
  const later = rows.flatMap(r => r.members && r.mechanism?.due === 'M1'
    ? Object.entries(r.members).filter(([,run]) => run.milestone !== 'M1').map(([key]) => r.id + '/' + key) : []).sort();
  assert.equal(later.length, 66);
  assert.deepEqual(later, intake.laterFamilyMembers.map(r => r.id).sort());
});
test('M1 census source intake detects removed and duplicate source identities', () => {
  assert.throws(() => project([...rows, rows[0]]), /duplicate manifest row/);
  assert.notDeepEqual(project(rows.filter(r => r.id !== 'P1-B1')), intake.manifestProjection.map(r => r.id).sort());
  const ownLine = map.split('\n').find(line => line.includes(',"own",'));
  assert(ownLine);
  assert.notDeepEqual(ownRows(map.replace(ownLine + '\n', '')), intake.s176Own.map(r => r.id).sort());
  assert.notDeepEqual(namedCases(p8.replace(/^\| P8-L13 \|.*$/m, '')), intake.namedPart8Cases.map(r => r.id));
});
