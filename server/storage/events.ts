/**
 * The in-process bus of committed writes (design 0002, D2-5). `createStorage` publishes after each
 * commit; the SSE route (`GET /api/storage/events`) and the test harness listen.
 */
import type { StorageChange } from '../../src/utils/storageApi.ts';

export type ChangeListener = (change: StorageChange) => void;

export function createEvents() {
  const listeners = new Set<ChangeListener>();
  return {
    publish(change: StorageChange) {
      // The write is committed: a listener that fails must not stop the others or fail the write
      for (const listener of [...listeners]) {
        try {
          listener(change);
        } catch {
          // A broken event stream closes itself
        }
      }
    },
    subscribe(listener: ChangeListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear: () => listeners.clear(),
  };
}
