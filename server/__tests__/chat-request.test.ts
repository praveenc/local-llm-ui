// @vitest-environment node
import { createServer, get as httpGet } from 'http';
import type { IncomingHttpHeaders } from 'http';
import type { AddressInfo } from 'net';
import { describe, expect, it } from 'vitest';

import {
  MAX_ERROR_LENGTH,
  abortOnClose,
  capErrorText,
  isAbortAfterClientLeft,
  readChatRequest,
  sendJsonError,
  startEventStream,
} from '../security';
import type { ChatRequest } from '../security';
import { BAD_BODIES } from './fixtures/chat-proxy-harness';

/** Run readChatRequest on one body. Returns the status, the JSON body, and the parsed request */
async function read(body: string, maxSize?: number) {
  let request: ChatRequest | null | undefined;
  const server = createServer((req, res) => {
    void readChatRequest(req, res, { maxSize }).then((value) => {
      request = value;
      if (value) res.end('ok');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    const text = await response.text();
    return { status: response.status, text, request };
  } finally {
    server.close();
  }
}

const hi = { role: 'user', content: 'Hi' };

describe('readChatRequest', () => {
  it.each(BAD_BODIES)('answers 400 JSON for %s', async (_name, body) => {
    const { status, text, request } = await read(body);
    expect(status).toBe(400);
    expect(typeof (JSON.parse(text) as { error: unknown }).error).toBe('string');
    expect(request).toBeNull();
  });

  it.each([
    ['invalid JSON', '{', 'Invalid JSON body'],
    [
      'a tool message',
      '{"model":"m","messages":[{"role":"tool","content":"x"}]}',
      'Invalid messages array',
    ],
    [
      'only empty messages',
      '{"model":"m","messages":[{"role":"user","content":" "}]}',
      'At least one non-empty message is required',
    ],
    [
      'an ask_user flag that is not a boolean',
      '{"model":"m","messages":[{"role":"user","content":"Hi"}],"enableAskUser":"yes"}',
      'enableAskUser must be a boolean',
    ],
    [
      'a file on an assistant message',
      '{"model":"m","messages":[{"role":"assistant","content":"","files":[{"name":"a.png","format":"png","bytes":"AA=="}]}]}',
      'Invalid messages array',
    ],
    [
      'an MCP server that is not an object',
      '{"model":"m","messages":[{"role":"user","content":"Hi"}],"mcpServers":[1]}',
      'mcpServers must be an array of objects',
    ],
  ])('names the problem for %s', async (_name, body, error) => {
    expect(JSON.parse((await read(body)).text)).toEqual({ error });
  });

  it('takes the bodies that the browser sends', async () => {
    // As useChat.ts builds them: files on every message, thinking effort, tool steps
    const body = {
      model: 'us.anthropic.claude-sonnet-4-5-20250929-v1:0',
      messages: [
        { role: 'system', content: 'Be brief', files: [] },
        { role: 'user', content: 'Hi', files: [{ name: 'a.pdf', format: 'pdf', bytes: 'AA==' }] },
        { role: 'assistant', content: 'Hello', files: [] },
      ],
      max_tokens: 4096,
      maxToolSteps: 10,
      enableWebSearch: false,
      enableAskUser: true,
      askUserTimeoutMinutes: 10,
      thinkingEffort: 'high',
      mcpServers: [{ id: 'x', name: 'x', type: 'stdio', command: 'npx', enabled: true }],
      provider: 'groq',
    };
    const { status, request } = await read(JSON.stringify(body));
    expect(status).toBe(200);
    expect(request).toEqual(body);
  });

  it.each([
    // An LM Studio model id is a file path
    'lmstudio-community/Qwen3 8B (Q4_K_M)+x/model.gguf',
    'qwen3:8b',
    'm'.repeat(256),
    'modèle-ü',
  ])('takes the model id %s', async (model) => {
    expect((await read(JSON.stringify({ model, messages: [hi] }))).status).toBe(200);
  });

  it('leaves out messages with no text and no files, and keeps the rest in order', async () => {
    const { request } = await read(
      JSON.stringify({
        model: 'm',
        messages: [
          { role: 'user', content: '  ' },
          { role: 'user', content: '', files: [{ name: 'a', format: 'png', bytes: '' }] },
          hi,
        ],
      })
    );
    expect(request?.messages).toEqual([
      { role: 'user', content: '', files: [{ name: 'a', format: 'png', bytes: '' }] },
      hi,
    ]);
  });

  describe('files', () => {
    const withFiles = (files: unknown[]) =>
      JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'Hi', files }] });
    const file = (over: Record<string, unknown> = {}) => ({
      name: 'a.png',
      format: 'png',
      bytes: 'AA==',
      ...over,
    });
    // Base64 of 4.5 MB + 3 bytes: one group over the limit
    const overLimit = 'A'.repeat(((4.5 * 1024 * 1024 + 3) / 3) * 4);

    it.each([
      ['26 files', Array.from({ length: 26 }, () => file())],
      ['an empty name', [file({ name: '' })]],
      ['a 256-character name', [file({ name: `${'n'.repeat(252)}.png` })]],
      ['a control character in the name', [file({ name: 'a\nb.png' })]],
      ['a line separator in the name', [file({ name: 'a\u2028b.png' })]],
      ['a paragraph separator in the name', [file({ name: 'a\u2029b.png' })]],
      ['a bidi override in the name', [file({ name: 'gnp\u202Eb.png' })]],
      ['a bidi isolate in the name', [file({ name: 'a\u2068b.png' })]],
      ['a format that is not in the list', [file({ format: 'exe' })]],
      ['an svg format', [file({ format: 'svg' })]],
      ['bytes that are not base64', [file({ bytes: 'not base64!' })]],
      ['bytes with a bad length', [file({ bytes: 'AAA' })]],
      ['a file over 4.5 MB', [file({ bytes: overLimit })]],
    ])('answers 400 for %s', async (_name, files) => {
      const { status, request } = await read(withFiles(files), 12 * 1024 * 1024);
      expect(status).toBe(400);
      expect(request).toBeNull();
    });

    it.each([
      ['21 images', Array.from({ length: 21 }, () => file()), 'at most 20 images'],
      [
        '6 documents',
        Array.from({ length: 6 }, () => file({ name: 'a.md', format: 'md' })),
        'at most 5 files that are not images',
      ],
      [
        'more than 7.5 MB in total',
        [
          file({ bytes: overLimit.slice(0, 4 * 1024 * 1024) }),
          file({ bytes: overLimit.slice(0, 4 * 1024 * 1024) }),
          file({ bytes: overLimit.slice(0, 4 * 1024 * 1024) }),
        ],
        '7.5 MB',
      ],
    ])('names the limit for %s', async (_name, files, words) => {
      const { status, text } = await read(withFiles(files), 20 * 1024 * 1024);
      expect(status).toBe(400);
      expect((JSON.parse(text) as { error: string }).error).toContain(words);
    });

    it('takes a 255-character name, a text format, and a file of exactly 4.5 MB', async () => {
      const exact = 'A'.repeat(((4.5 * 1024 * 1024) / 3) * 4);
      const files = [
        file({ name: `${'n'.repeat(251)}.png` }),
        file({ name: 'notes.ts', format: 'ts' }),
        file({ name: 'big.pdf', format: 'pdf', bytes: exact }),
      ];
      expect((await read(withFiles(files), 12 * 1024 * 1024)).status).toBe(200);
    });
  });

  it('counts the body limit in bytes', async () => {
    // 400 euro signs: 400 characters, 1,200 bytes
    const body = JSON.stringify({
      model: 'm',
      messages: [{ role: 'user', content: '€'.repeat(400) }],
    });
    expect(body.length).toBeLessThan(1024);
    const { status, text } = await read(body, 1024);
    expect(status).toBe(413);
    expect(JSON.parse(text)).toEqual({ error: 'Request body too large' });
  });

  it('keeps a character that is split across two chunks', async () => {
    const content = '€'.repeat(50_000);
    const { request } = await read(
      JSON.stringify({ model: 'm', messages: [{ role: 'user', content }] })
    );
    expect(request?.messages[0].content).toBe(content);
  });
});

describe('readChatRequest with assistant parts', () => {
  const call = { type: 'tool-call', toolCallId: 'c1', toolName: 'webSearch', input: { q: 'x' } };
  const result = { type: 'tool-result', toolCallId: 'c1', toolName: 'webSearch', output: 'r' };
  const body = (parts: unknown[], content = 'Found it.', role = 'assistant') =>
    JSON.stringify({
      model: 'm',
      messages: [hi, { role, content, parts }, { role: 'user', content: 'And?' }],
    });

  it('takes text, tool calls, and tool results in order', async () => {
    const parts = [call, result, { type: 'text', text: 'Found it.' }];
    const { status, request } = await read(body(parts));
    expect(status).toBe(200);
    expect(request?.messages[1].parts).toEqual(parts);
  });

  it('keeps a reply that has tool steps and no text', async () => {
    const { request } = await read(body([call, result], ''));
    expect(request?.messages).toHaveLength(3);
  });

  it.each([
    ['an unknown part type', [{ type: 'reasoning', text: 'hm' }]],
    ['a file part', [{ type: 'file', attachmentId: 'a' }]],
    ['a result with no call', [result]],
    ['a call with no result', [call]],
    ['a result before its call', [result, call]],
    ['the same call twice', [call, result, call, result]],
    [
      'an empty tool call id',
      [
        { ...call, toolCallId: '' },
        { ...result, toolCallId: '' },
      ],
    ],
    [
      'a tool call id over 128 characters',
      [
        { ...call, toolCallId: 'i'.repeat(129) },
        { ...result, toolCallId: 'i'.repeat(129) },
      ],
    ],
    [
      'a tool name with a space',
      [
        { ...call, toolName: 'a b' },
        { ...result, toolName: 'a b' },
      ],
    ],
    [
      'a tool name over 128 characters',
      [
        { ...call, toolName: 'n'.repeat(129) },
        { ...result, toolName: 'n'.repeat(129) },
      ],
    ],
    ['more than 200 parts', Array.from({ length: 201 }, () => ({ type: 'text', text: '' }))],
    ['text with a control character', [{ type: 'text', text: 'a\u0000b' }]],
    ['a flag that is not a boolean', [call, { ...result, isError: 'yes' }]],
  ])('answers 400 for %s', async (_name, parts) => {
    const text = parts
      .map((p) => ((p as { type: string }).type === 'text' ? (p as { text: string }).text : ''))
      .join('');
    const response = await read(body(parts, text));
    expect(response.status).toBe(400);
    expect(JSON.parse(response.text)).toEqual({ error: 'Invalid chat request' });
  });

  it('answers 400 when the content is not the text of the parts', async () => {
    const response = await read(body([{ type: 'text', text: 'One' }], 'Two'));
    expect(JSON.parse(response.text)).toEqual({ error: 'Invalid chat request' });
  });

  it('answers 400 for parts on a user message', async () => {
    const response = await read(body([{ type: 'text', text: 'Hi' }], 'Hi', 'user'));
    expect(JSON.parse(response.text)).toEqual({ error: 'Invalid chat request' });
  });

  it('takes text with a line feed, a tab, and a return', async () => {
    const text = 'a\nb\tc\r';
    expect((await read(body([{ type: 'text', text }], text))).status).toBe(200);
  });
});

describe('capErrorText and sendJsonError', () => {
  it('cuts a long text to 500 characters and leaves a short one', () => {
    expect(capErrorText('x'.repeat(5000))).toHaveLength(MAX_ERROR_LENGTH);
    expect(capErrorText('short')).toBe('short');
  });

  it('does not leave half of a character at the cut', () => {
    const text = `${'x'.repeat(MAX_ERROR_LENGTH - 1)}😀tail`;
    expect(capErrorText(text)).toBe('x'.repeat(MAX_ERROR_LENGTH - 1));
  });

  it('sends a capped JSON error', async () => {
    const server = createServer((_req, res) => sendJsonError(res, 502, 'e'.repeat(5000)));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      expect(response.status).toBe(502);
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(((await response.json()) as { error: string }).error).toHaveLength(500);
    } finally {
      server.close();
    }
  });
});

describe('sendJsonError after startEventStream', () => {
  it('replaces the SSE headers when no byte went out', async () => {
    const server = createServer((_req, res) => {
      startEventStream(res);
      sendJsonError(res, 500, 'The model call failed');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      // A raw request: fetch hides the connection header
      const { port } = server.address() as AddressInfo;
      const reply = await new Promise<{
        status?: number;
        headers: IncomingHttpHeaders;
        body: string;
      }>((resolve, reject) => {
        httpGet({ host: '127.0.0.1', port, agent: false }, (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        }).on('error', reject);
      });
      expect(reply.status).toBe(500);
      expect(reply.headers['content-type']).toBe('application/json');
      expect(reply.headers['cache-control']).toBe('no-store');
      expect(reply.headers.connection).not.toBe('keep-alive');
      expect(JSON.parse(reply.body)).toEqual({ error: 'The model call failed' });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe('isAbortAfterClientLeft', () => {
  const abortError = new DOMException('This operation was aborted', 'AbortError');
  const gone = { destroyed: true } as unknown as Parameters<typeof isAbortAfterClientLeft>[1];
  const here = { destroyed: false } as unknown as Parameters<typeof isAbortAfterClientLeft>[1];

  it('is true only for an AbortError after the connection closed', () => {
    expect(isAbortAfterClientLeft(abortError, gone)).toBe(true);
    expect(isAbortAfterClientLeft(abortError, here)).toBe(false);
    expect(isAbortAfterClientLeft(new Error('socket hang up'), gone)).toBe(false);
    expect(isAbortAfterClientLeft('AbortError', gone)).toBe(false);
  });
});

describe('startEventStream', () => {
  it('sets the SSE headers', async () => {
    const server = createServer((_req, res) => {
      startEventStream(res);
      res.end('data: [DONE]\n\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      expect(response.headers.get('content-type')).toBe('text/event-stream');
      expect(response.headers.get('cache-control')).toBe('no-cache');
      await response.text();
    } finally {
      server.close();
    }
  });
});

describe('abortOnClose', () => {
  /** Start a request whose handler reads the body, gets the signal, and writes one chunk */
  async function run(clientLeaves: boolean) {
    let signal: AbortSignal | undefined;
    const server = createServer(async (req, res) => {
      for await (const chunk of req) void chunk;
      signal = abortOnClose(res);
      res.write('data: x\n\n');
      if (!clientLeaves) res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const controller = new AbortController();
    try {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, {
        method: 'POST',
        body: '{}',
        signal: controller.signal,
      });
      await response.body?.getReader().read();
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (clientLeaves) controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 200));
      return signal;
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  it('aborts when the client leaves after the body was read', async () => {
    expect((await run(true))?.aborted).toBe(true);
  });

  it('does not abort after the response ended', async () => {
    expect((await run(false))?.aborted).toBe(false);
  });

  it('aborts at once when the connection is already closed', async () => {
    let signal: AbortSignal | undefined;
    const server = createServer((_req, res) => {
      res.on('close', () => {
        signal = abortOnClose(res);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const controller = new AbortController();
    const request = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, {
      signal: controller.signal,
    }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 150));
    controller.abort();
    await request;
    await new Promise((resolve) => setTimeout(resolve, 150));
    server.closeAllConnections();
    server.close();
    expect(signal?.aborted).toBe(true);
  });
});
