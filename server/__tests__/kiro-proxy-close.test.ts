// @vitest-environment node
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createKiroProxy } from '../kiro-proxy.ts';
import { shutdownKiroAgent } from '../kiro/agent.ts';

vi.mock('../kiro/agent.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../kiro/agent.ts')>();
  return { ...actual, getKiroAgent: vi.fn(() => ({})), shutdownKiroAgent: vi.fn() };
});

const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function serve(proxy: ReturnType<typeof createKiroProxy>): Promise<string> {
  const server = createServer((req, res) => void proxy(req, res, () => res.end()));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('the Kiro proxy', () => {
  it('close() waits until the shared Kiro agent has stopped', async () => {
    let stopped!: () => void;
    vi.mocked(shutdownKiroAgent).mockReturnValue(new Promise<void>((r) => (stopped = r)));
    const proxy = createKiroProxy({ reader: { read: async () => ({ state: 'not-installed' }) } });
    // The models route uses the shared agent
    const res = await fetch(`${await serve(proxy)}/api/kiro/models`, { method: 'POST' });
    expect(res.status).toBe(200);
    let closed = false;
    const closing = proxy.close().then(() => (closed = true));
    await new Promise((r) => setImmediate(r));
    expect(closed).toBe(false);
    stopped();
    await closing;
    expect(closed).toBe(true);
  });
});
