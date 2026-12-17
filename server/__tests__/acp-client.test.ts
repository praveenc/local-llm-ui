// @vitest-environment node
import { spawn } from 'child_process';
import path from 'path';
import { PassThrough } from 'stream';
import { fileURLToPath } from 'url';
import { describe, expect, it, vi } from 'vitest';

import { AcpClosedError, AcpConnection, AcpError, AcpTimeoutError } from '../acp/client.ts';
import { stopProcessTree } from '../acp/process.ts';

const FAKE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'fake-kiro-acp.mjs'
);

function pair(maxLineBytes?: number) {
  const fromAgent = new PassThrough();
  const toAgent = new PassThrough();
  const conn = new AcpConnection(fromAgent, toAgent, { maxLineBytes });
  const sent: Record<string, unknown>[] = [];
  let rest = '';
  toAgent.on('data', (chunk: Buffer) => {
    rest += chunk.toString();
    let i;
    while ((i = rest.indexOf('\n')) >= 0) {
      sent.push(JSON.parse(rest.slice(0, i)) as Record<string, unknown>);
      rest = rest.slice(i + 1);
    }
  });
  return { conn, fromAgent, toAgent, sent };
}

const tick = () => new Promise((r) => setImmediate(r));
const line = (msg: object) => `${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`;

describe('AcpConnection framing', () => {
  it('joins a message split over chunks and splits chunks with several messages', async () => {
    const { conn, fromAgent } = pair();
    const notes: unknown[] = [];
    conn.onNotification((method, params) => notes.push([method, params]));
    const a = conn.request<{ x: number }>('a', {});
    const b = conn.request<{ x: number }>('b', {});
    const text = line({ id: 1, result: { x: 1 } }) + line({ method: 'n', params: { é: 'ü' } });
    const bytes = Buffer.from(text);
    // Split inside a multi-byte character, then send the rest with a second message
    fromAgent.write(bytes.subarray(0, 5));
    fromAgent.write(bytes.subarray(5, bytes.length - 4));
    fromAgent.write(
      Buffer.concat([
        bytes.subarray(bytes.length - 4),
        Buffer.from(line({ id: 2, result: { x: 2 } })),
      ])
    );
    expect(await a).toEqual({ x: 1 });
    expect(await b).toEqual({ x: 2 });
    expect(notes).toEqual([['n', { é: 'ü' }]]);
  });

  it('ignores lines that are not JSON and counts them', async () => {
    const { conn, fromAgent } = pair();
    const p = conn.request('a', {});
    fromAgent.write('Cannot open directory\n[1,2]\n\n' + line({ id: 1, result: 'ok' }));
    expect(await p).toBe('ok');
    expect(conn.ignoredLines).toBe(2);
    expect(conn.closed).toBe(false);
  });

  it('closes when one line is larger than the limit', async () => {
    const { conn, fromAgent } = pair(100);
    const p = conn.request('a', {});
    fromAgent.write('x'.repeat(60));
    fromAgent.write('x'.repeat(60));
    await expect(p).rejects.toBeInstanceOf(AcpClosedError);
    expect(conn.closed).toBe(true);
  });
});

describe('AcpConnection requests', () => {
  it('rejects with AcpError on an error answer', async () => {
    const { conn, fromAgent } = pair();
    const p = conn.request('session/new', {});
    fromAgent.write(
      line({ id: 1, error: { code: -32000, message: 'Authentication required', data: { a: 1 } } })
    );
    const error = await p.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AcpError);
    expect(error).toMatchObject({
      code: -32000,
      message: 'Authentication required',
      data: { a: 1 },
    });
  });

  it('times out a request and keeps the connection open', async () => {
    const { conn, fromAgent, sent } = pair();
    await expect(conn.request('slow', {}, { timeoutMs: 20 })).rejects.toBeInstanceOf(
      AcpTimeoutError
    );
    expect(conn.closed).toBe(false);
    // The late answer is dropped, the next request works
    fromAgent.write(line({ id: 1, result: 'late' }));
    const next = conn.request('next', {});
    fromAgent.write(line({ id: 2, result: 'ok' }));
    expect(await next).toBe('ok');
    expect(sent.map((m) => m.method)).toEqual(['slow', 'next']);
  });

  it('gives a late answer to onLate once, and an error answer to nothing', async () => {
    const { conn, fromAgent } = pair();
    const late: unknown[] = [];
    const onLate = (result: unknown) => late.push(result);
    await expect(conn.request('slow', {}, { timeoutMs: 10, onLate })).rejects.toBeInstanceOf(
      AcpTimeoutError
    );
    await expect(conn.request('fails', {}, { timeoutMs: 10, onLate })).rejects.toBeInstanceOf(
      AcpTimeoutError
    );
    fromAgent.write(line({ id: 1, result: { sessionId: 's2' } }));
    fromAgent.write(line({ id: 1, result: { sessionId: 'again' } }));
    fromAgent.write(line({ id: 2, error: { code: -32603, message: 'failed' } }));
    // An answer in time does not go to onLate
    const quick = conn.request('quick', {}, { timeoutMs: 1000, onLate });
    fromAgent.write(line({ id: 3, result: 'ok' }));
    expect(await quick).toBe('ok');
    expect(late).toEqual([{ sessionId: 's2' }]);
    expect(conn.closed).toBe(false);
  });

  it('keeps reading when onLate throws', async () => {
    const { conn, fromAgent } = pair();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const onLate = () => {
      throw new Error('boom');
    };
    await expect(conn.request('slow', {}, { timeoutMs: 10, onLate })).rejects.toBeInstanceOf(
      AcpTimeoutError
    );
    fromAgent.write(line({ id: 1, result: {} }));
    const next = conn.request('next', {});
    fromAgent.write(line({ id: 2, result: 'ok' }));
    expect(await next).toBe('ok');
    expect(warn).toHaveBeenCalledWith('[acp] late answer handler failed: boom');
    warn.mockRestore();
  });

  it('answers -32601 at once to an agent request that it does not know', async () => {
    const { conn, fromAgent, sent } = pair();
    conn.onRequest((method) => (method === 'known' ? Promise.resolve({ ok: true }) : undefined));
    fromAgent.write(line({ id: 7, method: 'fs/read_text_file', params: {} }));
    fromAgent.write(line({ id: 'x', method: 'known', params: {} }));
    await tick();
    await tick();
    expect(sent).toEqual([
      {
        jsonrpc: '2.0',
        id: 7,
        error: { code: -32601, message: 'Method not found: fs/read_text_file' },
      },
      { jsonrpc: '2.0', id: 'x', result: { ok: true } },
    ]);
  });

  it('ignores an agent request whose id is not a string or a number', async () => {
    const { conn, fromAgent, sent } = pair();
    conn.onRequest(() => Promise.resolve({ ok: true }));
    fromAgent.write(line({ id: { a: 1 }, method: 'known', params: {} }));
    fromAgent.write(line({ id: [1], method: 'known', params: {} }));
    await tick();
    await tick();
    expect(sent).toEqual([]);
    expect(conn.ignoredLines).toBe(2);
  });

  it('answers -32601 when no request handler is set', async () => {
    const { fromAgent, sent } = pair();
    fromAgent.write(line({ id: 3, method: 'session/request_permission', params: {} }));
    await tick();
    expect(sent[0]).toMatchObject({ id: 3, error: { code: -32601 } });
  });

  it('runs onSettled when the answer line is handled, before the next line of the same chunk', async () => {
    const { conn, fromAgent } = pair();
    const order: string[] = [];
    conn.onNotification((method) => order.push(method));
    const answered = conn.request('a', {}, { onSettled: () => order.push('settled') });
    fromAgent.write(line({ id: 1, result: { ok: true } }) + line({ method: 'late', params: {} }));
    await expect(answered).resolves.toEqual({ ok: true });
    expect(order).toEqual(['settled', 'late']);
  });

  it('runs onSettled once on a timeout and on a close', async () => {
    const { conn, fromAgent } = pair();
    let timedOut = 0;
    let closed = 0;
    const slow = conn.request('slow', {}, { timeoutMs: 10, onSettled: () => (timedOut += 1) });
    await expect(slow).rejects.toBeInstanceOf(AcpTimeoutError);
    // The late answer of a timed-out request runs nothing
    fromAgent.write(line({ id: 1, result: {} }));
    const open = conn.request('open', {}, { onSettled: () => (closed += 1) });
    fromAgent.end();
    await expect(open).rejects.toBeInstanceOf(AcpClosedError);
    expect([timedOut, closed]).toEqual([1, 1]);
  });

  it('rejects every pending request on stream end, emits close once, and writes nothing after', async () => {
    const { conn, fromAgent, sent } = pair();
    const closes: unknown[] = [];
    conn.onClose((info) => closes.push(info.reason));
    const a = conn.request('a', {});
    const b = conn.request('b', {}, { timeoutMs: 10_000 });
    fromAgent.end();
    await expect(a).rejects.toBeInstanceOf(AcpClosedError);
    await expect(b).rejects.toBeInstanceOf(AcpClosedError);
    conn.notify('x', {});
    await expect(conn.request('c', {})).rejects.toBeInstanceOf(AcpClosedError);
    expect(closes).toEqual(['stream end']);
    expect(sent.map((m) => m.method)).toEqual(['a', 'b']);
  });

  it('closes and rejects a request when the agent can no longer read', async () => {
    const { conn, toAgent } = pair();
    toAgent.destroy();
    await expect(conn.request('a', {})).rejects.toBeInstanceOf(AcpClosedError);
    expect(conn.closed).toBe(true);
  });

  it('logs a notification handler that throws a value that is not an Error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { conn, fromAgent } = pair();
    const notes: string[] = [];
    conn.onNotification(() => {
      throw null;
    });
    conn.onNotification((method) => notes.push(method));
    fromAgent.write(line({ method: 'n', params: {} }));
    await tick();
    expect(notes).toEqual(['n']);
    expect(warn).toHaveBeenCalledWith('[acp] notification handler failed: unknown error');
    warn.mockRestore();
  });
});

describe('AcpConnection with the fake kiro-cli', () => {
  it('initializes, ignores the non-JSON line, and closes with the exit code', async () => {
    const child = spawn(
      process.execPath,
      [FAKE, 'acp', '--agent-engine', 'v3', '--auth-method', 'cli'],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      }
    );
    const conn = AcpConnection.fromChild(child);
    const notes: string[] = [];
    conn.onNotification((method) => notes.push(method));
    const closed = new Promise((resolve) => conn.onClose(resolve));
    const init = await conn.request<{ agentCapabilities: { loadSession: boolean } }>(
      'initialize',
      { protocolVersion: 1 },
      { timeoutMs: 5000 }
    );
    expect(init.agentCapabilities.loadSession).toBe(true);
    const created = await conn.request<{ sessionId: string }>('session/new', {
      cwd: '/tmp',
      mcpServers: [],
    });
    expect(created.sessionId).toMatch(/^sess_/);
    expect(notes).toContain('_kiro/mcp/status');
    expect(conn.ignoredLines).toBe(1);
    // The fake exits with 0 when its stdin ends. Wait for that exit, with no grace time that a
    // busy host can use up before the exit (stopProcessTree would then send SIGTERM).
    const exited = new Promise<number | null>((resolve) =>
      child.once('exit', (code) => resolve(code))
    );
    try {
      child.stdin.end();
      expect(await exited).toBe(0);
      expect(await closed).toMatchObject({ reason: expect.any(String) });
      expect(child.exitCode).toBe(0);
    } finally {
      await stopProcessTree(child, { graceMs: 0, killMs: 1000 });
    }
  });
});
