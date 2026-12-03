// Stand-in preparer for probe P5 (`supervisor-p5.test.ts`): connects to the
// test's IPC socket/pipe, announces its run and pid, optionally emits periodic
// late submissions, and watches the supervisor's pipe when WATCH_PARENT=1.
import net from 'node:net';
import { watchSupervisor } from '../../src/adapters/node/supervisor.ts';

const [endpoint, runText] = process.argv.slice(2);
const socket = net.connect(endpoint!, () => {
  socket.write(JSON.stringify({ hello: runText, pid: process.pid }) + '\n');
});
socket.on('error', () => {});

if (process.env.WATCH_PARENT === '1') watchSupervisor();

const interval = setInterval(() => {
  if (process.env.LATE === '1' && !socket.destroyed && socket.writable) {
    socket.write(JSON.stringify({ submission: runText }) + '\n');
  }
}, 100);
interval.ref();
