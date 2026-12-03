// P3b negative control: stop without closing, leaving a live WAL beside the file.
import { openNodeStore } from '../support/node-store-driver.ts';

const file = process.argv[2];
if (!file) throw new Error('stale WAL child: database path');
const store = await openNodeStore(file, '{"campaign":"p3b"}');
for (let n = 1; n <= 30; n++) await store.commit({
  commit: n,
  row: { text: `{"commit":${n}}` },
  entries: [{ seq: n, text: `{"seq":${n}}` }],
  records: [{ text: `{"n":${n}}` }],
});
process.kill(process.pid, 'SIGKILL');
