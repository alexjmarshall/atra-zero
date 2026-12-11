// M1.24G1 frozen source integrity only. This does not certify any scenario.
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

type Fixture = { id: string; sourceCase: string; sourceAnchor: string; route: string; owner: string; manifestIds: string[]; fixtureAndOrder: string };
type Mapping = { id: string; sourceOrdinal: number; zero: string; home: string; proves: string; authority: string; assertion: string; refusals: string; p05: string; note: string; m1Mechanisms: { fixtureCandidates: string[] }[] };
type Part1 = { id: string; sourceCase: string; sourcePredicate: string; route: string; owner: string; fixture: string; predicate: string; api: string; completeCasePrerequisite: string; completeCaseMilestone: string };
const fixtures = (JSON.parse(read('part8-fixtures-frozen.json')) as {rows: Fixture[]}).rows;
const mappings = (JSON.parse(read('s176-mapping-frozen.json')) as {rows: Mapping[]}).rows;
const p1 = (JSON.parse(read('part1-mechanisms-frozen.json')) as {rows: Part1[]}).rows;
const p1text = read('source-part1-cases.md');
const part1cases = [...p1text.matchAll(/^\| B(\d+) \| (.*?) \| (.*?) \|$/gm)];
function checkPart1(data: Part1[]) {
  assert.equal(new Set(data.map(x => x.id)).size, data.length, 'duplicate Part 1 identity');
  assert.deepEqual(data.map(x => x.id).sort(), part1cases.map(x => 'P1-B' + x[1]).sort());
  assert.deepEqual(data.map(x => x.id).sort(), project(rows).filter(x => x.startsWith('P1-')));
  for (const x of data) {
    const source = part1cases.find(c => 'P1-B' + c[1] === x.id)!;
    assert.equal(x.sourceCase, source[2]);
    assert.equal(x.sourcePredicate, source[3]);
    assert.equal(x.route, 'mechanism');
    assert.equal(x.owner, 'M1.24G3b');
    assert.equal(x.completeCaseMilestone, 'M4');
    assert(x.fixture && x.predicate && x.api && x.completeCasePrerequisite);
  }
}
function checkFixtureLinks(data: Fixture[]) {
  assert.equal(new Set(data.map(x => x.id)).size, data.length, 'duplicate fixture identity');
  const expected = [...project(rows), ...intake.laterFamilyMembers.map(r => r.id)].filter(x => /^P8-L\d+(?:\/|$)/.test(x)).sort();
  assert.deepEqual([...new Set(data.flatMap(x => x.manifestIds))].sort(), expected, 'missing or unknown Part 8 manifest link');
  for (const x of data) {
    const line = p8.split('\n').find(l => l.startsWith('| ' + x.sourceCase + ' |'));
    assert(line && line.includes(x.sourceAnchor), 'missing source anchor: ' + x.id);
    assert(x.id.startsWith(x.sourceCase + '/'));
    assert(x.fixtureAndOrder && x.owner);
    assert(x.route !== 'special' || x.sourceCase === 'P8-L2', 'special route outside P8-L2');
  }
  // One explicit order pair from the authority, not merely the manifest member.
  const l13 = p8.split('\n').find(l => l.startsWith('| P8-L13 |'))!;
  assert(l13.includes("Lienhart's and Barbara's messages arriving together") && l13.includes('in each order the schedule names'));
  for (const order of ['concurrent-lienhart-then-barbara', 'concurrent-barbara-then-lienhart']) {
    assert(data.some(x => x.sourceCase === 'P8-L13' && x.fixtureAndOrder === order), 'missing concurrent order: ' + order);
  }
}
function checkMappingLinks(data: Mapping[], fixtureData: Fixture[]) {
  const own = map.trimEnd().split('\n').slice(1).map(line => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m => m[1].replace(/""/g, '"'))).filter(c => c[2] === 'own');
  assert.equal(new Set(data.map(x => x.id)).size, data.length, 'duplicate S176 identity');
  assert.deepEqual(data.map(x => 'S157:' + x.id).sort(), ownRows(map));
  const ids = new Set(fixtureData.map(x => x.id));
  for (const x of data) {
    assert.deepEqual([x.id,x.zero,x.home,x.proves,x.authority,x.assertion,x.refusals,x.p05,x.note], own[x.sourceOrdinal], 'S176 source row changed: ' + x.id);
    for (const m of x.m1Mechanisms) for (const id of m.fixtureCandidates) assert(ids.has(id), 'unknown fixture candidate: ' + id);
  }
}
test('frozen crosslinks preserve Part 1, Part 8 manifest links and all S176 own source rows', () => {
  checkPart1(p1);
  checkFixtureLinks(fixtures);
  checkMappingLinks(mappings, fixtures);
});
test('frozen crosslinks reject omissions, duplicates, wrong special route and changed source rows', () => {
  assert.throws(() => checkPart1(p1.slice(1)));
  assert.throws(() => checkPart1([...p1,p1[0]!]), /duplicate/);
  assert.throws(() => checkFixtureLinks(fixtures.filter(x => x.fixtureAndOrder !== 'concurrent-barbara-then-lienhart')), /missing concurrent order/);
  assert.throws(() => checkFixtureLinks([...fixtures,fixtures[0]!]), /duplicate/);
  assert.throws(() => checkFixtureLinks(fixtures.map(x => x.id === 'P8-L4/restore-notice-identities' ? {...x,route:'special'} : x)), /special route/);
  assert.throws(() => checkMappingLinks(mappings.slice(1),fixtures));
  assert.throws(() => checkMappingLinks(mappings.map((x,i) => i === 0 ? {...x,assertion:'changed'} : x),fixtures), /source row changed/);
});
