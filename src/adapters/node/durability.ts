// The local adapter's directory durability (Part 11, section 8, pins 4 and 5, and
// section 19, the designer's ruling on Windows directory durability).
//
// Pins 4 and 5 put a directory `fsync` after a rename or unlink. On POSIX that is
// the barrier, performed here. On Windows an unprivileged Node process can't perform
// one (`fsync` on a directory fails with `EPERM`), so, under section 19:
//
// - the local adapter **fails closed by default** on Windows, refusing before it
//   modifies any campaign state (`requireDurableHost`), unless the explicit
//   development and test opt-in is set: the environment variable named by
//   `WINDOWS_OPT_IN` with the value `1`;
// - under the opt-in it runs, and says once, plainly, that a directory change may not
//   survive a power loss;
// - a barrier that didn't run is never reported as one that did: `syncDirectory`
//   answers `unsupported`, and the callers' diagnostics name that answer apart from
//   `synced`.
//
// Nothing here claims power-loss conformance on POSIX: the protocol is the intended
// one, not yet demonstrated (section 19).
import { closeSync, fsyncSync, openSync } from 'node:fs';

/** The environment variable whose value `1` opts a Windows host in, for development and tests. */
export const WINDOWS_OPT_IN = 'ATRA_ZERO_WINDOWS_UNSAFE_DIRECTORY_DURABILITY';

/** What a directory barrier did: `synced`, the platform's barrier ran; `unsupported`, there is none to run. */
export type DirectoryBarrier = 'synced' | 'unsupported';

/** The local adapter refused to touch campaign state on a host that can't make a directory change durable. */
export class DurabilityUnsupported extends Error {
  override readonly name = 'DurabilityUnsupported';
  constructor(platform: string) {
    super(
      `native ${platform} local hosting is not yet conforming: a directory change (rename or unlink) ` +
        'cannot be made durable against power loss, so the local adapter refuses before modifying ' +
        `campaign state (Part 11, section 19). For development and testing only, set ${WINDOWS_OPT_IN}=1.`,
    );
  }
}

let warned = false;

/** A test's stand-in for the platform barrier, set only by `traceDirectoryBarriers`. */
let barrierTrace: ((directory: string) => DirectoryBarrier) | null = null;

/**
 * Runs `fn` with every directory barrier handed to `barrier` in place of the
 * platform's, for tests that check which barriers run, in what order, and what a
 * failing one does. It verifies the protocol, not that a power cut is survived.
 * Nothing outside tests calls it.
 */
export function traceDirectoryBarriers<T>(barrier: (directory: string) => DirectoryBarrier, fn: () => T): T {
  if (barrierTrace !== null) throw new Error('directory barriers are already traced');
  barrierTrace = barrier;
  try {
    return fn();
  } finally {
    barrierTrace = null;
  }
}

/** Whether this host has no directory barrier the adapter can run. */
function lacksDirectoryBarrier(): boolean {
  return process.platform === 'win32';
}

/**
 * Throws `DurabilityUnsupported` on a host with no directory barrier unless the
 * development and test opt-in is set; under the opt-in, warns once that a directory
 * change may not survive a power loss. Every entry of the local adapter that may
 * modify campaign state calls this first.
 */
export function requireDurableHost(): void {
  if (!lacksDirectoryBarrier()) return;
  if (process.env[WINDOWS_OPT_IN] !== '1') throw new DurabilityUnsupported(process.platform);
  if (warned) return;
  warned = true;
  process.emitWarning(
    `${WINDOWS_OPT_IN}=1: native ${process.platform} local hosting is for development, testing and ` +
      'experimental play only. A directory change (rename or unlink) may not survive a power loss; ' +
      'integrity and recovery from a process kill are unaffected.',
    { code: 'ATRA_ZERO_DIRECTORY_DURABILITY' },
  );
}

/**
 * Fsyncs a directory, so a rename or unlink in it is durable, and answers `synced`.
 * On a host with no such barrier it runs nothing and answers `unsupported`; the
 * caller reports that answer as itself, never as a barrier performed.
 */
export function syncDirectory(directory: string): DirectoryBarrier {
  if (barrierTrace !== null) return barrierTrace(directory);
  if (lacksDirectoryBarrier()) return 'unsupported';
  const fd = openSync(directory, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return 'synced';
}
