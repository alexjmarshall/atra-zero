import { rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { checkReleaseMissing, current, earlier, missing, opening, type OpeningUnderTest } from './release-missing-vectors.ts';

// A minimal reference opening, independent of the engine. Each mutation breaks one observable guarantee.
const reference = (fault = ''): OpeningUnderTest => {
  let refused = 0;
  return async (s, b) => {
    const records = s.read().flatMap((c) => c.records);
    const latest = records.filter((r) => r.kind === 'opening').at(-1)!;
    const release = String(latest['release']);
    if (!b.carries.includes(release)) {
      refused++;
      if (fault === 'check') s.check(current);
      if (fault === 'write') await s.commit(opening(3, 3, current));
      if (fault === 'projection') s.projection();
      if (fault === 'admission') s.admission();
      if (fault !== 'once' || refused === 1) s.send(fault === 'leak' ? 'narrator' : 'steward', fault === 'ledger' ? 'ledger' : 'outside-store', {
        campaign: s.campaign, generation: s.generation, kind: 'release-missing',
        cause: { report: s.report(fault === 'earlier-report' ? 1 : latest.position.commit) + (fault === 'unstable-report' ? `-${refused}` : '') },
        release: fault === 'current' ? current : fault === 'earlier-release' ? earlier : release,
      });
      return { refused: fault === 'wrong-code' ? 'book-damaged' : 'release-missing' };
    }
    s.check(fault === 'wrong-recovery-release' ? current : missing);
    if (fault !== 'no-recovery-opening') await s.commit(opening(3, 3, b.current));
    if (fault === 'repeat-after-recovery') s.send('steward', 'outside-store', { kind: 'release-missing' });
    return fault === 'no-recovery' ? { refused: 'release-missing' } : {};
  };
};
test('P8-L2: the missing-release case passes the independent reference', async () => checkReleaseMissing(reference()));
for (const [fault, label] of [
  ['check', 'only the steward'], ['write', 'unchanged store bytes'], ['projection', 'only the steward'],
  ['admission', 'only the steward'], ['once', 'attempt 2'], ['leak', 'only the steward'],
  ['ledger', 'only the steward'], ['earlier-report', 'only the steward'], ['unstable-report', 'only the steward'],
  ['current', 'only the steward'], ['earlier-release', 'only the steward'], ['wrong-code', 'refusal'],
  ['wrong-recovery-release', 'checks under'], ['no-recovery-opening', 'opening is committed'],
  ['repeat-after-recovery', 'no more notice'], ['no-recovery', 'opening succeeds'],
] as const) {
  test(`P8-L2: rejects ${fault}`, async () => rejects(() => checkReleaseMissing(reference(fault)), (error: Error) => error.message.includes(label)));
}
