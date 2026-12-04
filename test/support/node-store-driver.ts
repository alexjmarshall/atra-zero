// M0.8 wires its adapter here. The oracle depends only on the Store port and
// this small test bridge, not on the adapter's constructor or table layout.
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Store } from '../../src/core/ports/store.ts';

export type CloseableStore = Store & { close(): void | Promise<void> };

const adapter = new URL('../../src/adapters/node/store.ts', import.meta.url);

export function nodeStoreAvailable(): boolean {
  if (existsSync(fileURLToPath(adapter))) return true;
  const dir = fileURLToPath(new URL('../../src/adapters/node/', import.meta.url));
  if (readdirSync(dir).some((name) => name.endsWith('.ts'))) {
    throw new Error('M0.8 adapter exists; wire its path and open function in test/support/node-store-driver.ts');
  }
  return false;
}

export async function openNodeStore(file: string, genesis: string): Promise<CloseableStore> {
  // M0.8 may change this bridge to fit its API; do not change the oracle.
  const module: unknown = await import(adapter.href);
  const open = (module as { openNodeStore?: (file: string, genesis: string) => CloseableStore | Promise<CloseableStore> }).openNodeStore;
  if (typeof open !== 'function') throw new Error('M0.8 must wire openNodeStore in test/support/node-store-driver.ts');
  return open(file, genesis);
}
