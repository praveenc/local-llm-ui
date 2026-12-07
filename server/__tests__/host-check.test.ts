// @vitest-environment node
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';

import { createHostCheck } from '../host-check.ts';

function check(host: string | undefined) {
  const next = vi.fn();
  const res = { writeHead: vi.fn(), end: vi.fn() };
  const req = { headers: host === undefined ? {} : { host } } as IncomingMessage;
  createHostCheck(5173)(req, res as unknown as ServerResponse, next);
  return { next, res };
}

describe('createHostCheck', () => {
  it.each(['localhost:5173', '127.0.0.1:5173', '[::1]:5173', 'LocalHost:5173'])(
    'lets %s through',
    (host) => {
      const { next, res } = check(host);
      expect(next).toHaveBeenCalledOnce();
      expect(res.writeHead).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['a wrong port', 'localhost:5174'],
    ['no port', 'localhost'],
    ['another host (DNS rebinding)', 'evil.example:5173'],
    ['a subdomain trick', 'localhost.evil.example:5173'],
    ['a missing Host', undefined],
  ])('refuses %s with 421', (_name, host) => {
    const { next, res } = check(host);
    expect(next).not.toHaveBeenCalled();
    expect(res.writeHead).toHaveBeenCalledWith(421, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    expect(res.end).toHaveBeenCalledWith(JSON.stringify({ error: 'Unknown host' }));
  });
});
