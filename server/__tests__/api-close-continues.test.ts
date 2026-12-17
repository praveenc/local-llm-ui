// @vitest-environment node
/**
 * `close()` of the api closes every part, also when an earlier part fails. Before, a storage that
 * failed to close left the MCP servers running.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { createLocalApi } from '../app.ts';
import { createStorage } from '../storage/index.ts';

const closeAllMCPClients = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../mcp-manager.ts', () => ({ closeAllMCPClients }));

it('stops the MCP servers when the storage fails to close, then gives the error', async () => {
  const home = mkdtempSync(join(tmpdir(), 'api-close-'));
  const storage = createStorage({ memory: true });
  const api = createLocalApi({
    home,
    storage: {
      ...storage,
      close: () => {
        storage.close();
        throw new Error('locked');
      },
    },
  });
  await expect(api.close()).rejects.toThrow('locked');
  expect(closeAllMCPClients).toHaveBeenCalledOnce();
  rmSync(home, { recursive: true, force: true });
});
