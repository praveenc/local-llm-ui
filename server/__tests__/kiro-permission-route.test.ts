// @vitest-environment node
import { createServer } from 'http';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { createPermissionRegistry } from '../acp/permission-registry.ts';
import type { PermissionRegistry } from '../acp/permission-registry.ts';
import type { Loose, PermissionOption } from '../acp/types.ts';
import {
  createKiroPermissionHandler,
  kiroPermissionAnswerLine,
  kiroPermissionAnswerLog,
} from '../kiro/permission-route.ts';

// Kiro 3.8.0 options (probe Q3), with the probe's option ids
const OPTIONS: PermissionOption[] = [
  { optionId: 'accept', name: 'Allow', kind: 'allow_once' },
  { optionId: 'always-accept', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'reject', name: 'Deny', kind: 'reject_once' },
  { optionId: 'always-reject', name: 'Always deny', kind: 'reject_always' },
];
const ID = '11111111-2222-4333-8444-555555555555';
// Kiro 3.8.0 tool call ids (probe Q4), with a placeholder tail
const SHELL_ID = 'run_command_toolu_bdrk_01AAAAAAAAAAAAAAAAAAAAAAAA';
const PLAIN_ID = 'toolu_bdrk_01AAAAAAAAAAAAAAAAAAAAAAAA';
const TITLE = 'rm -rf /tmp/x secret';
// The `_meta` of Kiro 3.8.0 questions (probe Q3), with placeholder values
const meta = (toolId: unknown, capability = 'mcp'): Loose => ({
  kiro: {
    toolId,
    consent: { capability, resource: 'secret-server/secret_tool', askType: 'implicit' },
    askKind: 'tool_call_approval',
  },
});
const MCP_TOOL_ID = 'mcp_aws_knowledge_mcp_server_aws___search_documentation';

let server: Server | undefined;
let log: MockInstance<typeof console.log>;

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (server) {
    const s = server;
    server = undefined;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

/** The real registry with Kiro's log, the real route, and a real HTTP server */
async function setup(): Promise<{ registry: PermissionRegistry; url: string }> {
  const registry = createPermissionRegistry({ onAnswered: kiroPermissionAnswerLog });
  const handler = createKiroPermissionHandler(registry);
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { registry, url: `http://127.0.0.1:${port}/api/kiro/permission` };
}

function ask(
  registry: PermissionRegistry,
  toolCallId: string,
  options: PermissionOption[] = OPTIONS,
  questionMeta?: Loose
) {
  return registry.ask({
    requestId: ID,
    toolCallId,
    title: TITLE,
    options,
    ...(questionMeta !== undefined && { meta: questionMeta }),
    signal: new AbortController().signal,
  });
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const lines = () => log.mock.calls.map((call) => String(call[0]));

describe('POST /api/kiro/permission log (#244)', () => {
  it('logs the option kind and the tool name of an answer, and no title or id', async () => {
    const { registry, url } = await setup();
    const asked = ask(registry, SHELL_ID);
    const res = await post(url, { requestId: ID, optionId: 'always-accept' });
    expect(res.status).toBe(200);
    expect(await asked).toEqual({ optionId: 'always-accept' });
    const line = String(log.mock.calls.at(-1)?.[0]);
    expect(line).toBe('[kiro] permission answer: answered (allow_always, run_command)');
    expect(line).toContain('allow_always');
    expect(line).toContain('run_command');
    const all = lines().join('\n');
    expect(all).not.toContain('secret');
    expect(all).not.toContain('rm -rf');
    expect(all).not.toContain(ID);
    expect(all).not.toContain(SHELL_ID);
    expect(all).not.toContain('always-accept');
    expect(lines()).toHaveLength(1);
  });

  it('says tool for an id with no prefix (read, MCP, skill load)', async () => {
    const { registry, url } = await setup();
    const asked = ask(registry, PLAIN_ID);
    expect((await post(url, { requestId: ID, optionId: 'accept' })).status).toBe(200);
    await asked;
    expect(lines()).toEqual(['[kiro] permission answer: answered (allow_once, tool)']);
  });

  it('logs the result only for an unknown question and an option that it does not list', async () => {
    const { registry, url } = await setup();
    expect((await post(url, { requestId: ID, optionId: 'accept' })).status).toBe(404);
    const asked = ask(registry, SHELL_ID);
    expect((await post(url, { requestId: ID, optionId: 'nope' })).status).toBe(400);
    expect(lines()).toEqual([
      '[kiro] permission answer: unknown',
      '[kiro] permission answer: invalid-option',
    ]);
    expect((await post(url, { requestId: ID, optionId: 'reject' })).status).toBe(200);
    await asked;
    expect(lines().at(-1)).toBe('[kiro] permission answer: answered (reject_once, run_command)');
  });

  it("logs Kiro's tool id of the question for an MCP tool and a skill (probe Q3)", async () => {
    const { registry, url } = await setup();
    const mcp = ask(registry, PLAIN_ID, OPTIONS, meta(MCP_TOOL_ID));
    expect((await post(url, { requestId: ID, optionId: 'always-accept' })).status).toBe(200);
    await mcp;
    const skill = ask(registry, PLAIN_ID, OPTIONS, meta('disclose_context', 'skill'));
    expect((await post(url, { requestId: ID, optionId: 'accept' })).status).toBe(200);
    await skill;
    expect(lines()).toEqual([
      `[kiro] permission answer: answered (allow_always, ${MCP_TOOL_ID})`,
      '[kiro] permission answer: answered (allow_once, disclose_context)',
    ]);
    const all = lines().join('\n');
    expect(all).not.toContain('secret');
    expect(all).not.toContain(PLAIN_ID);
  });

  it('says other for an option kind that is not one of the four', async () => {
    const { registry, url } = await setup();
    const asked = ask(registry, SHELL_ID, [
      { optionId: 'x1', name: 'Maybe', kind: 'allow_sometimes\n[kiro] fake' },
    ]);
    expect((await post(url, { requestId: ID, optionId: 'x1' })).status).toBe(200);
    await asked;
    expect(lines()).toEqual(['[kiro] permission answer: answered (other, run_command)']);
  });
});

describe('kiroPermissionAnswerLine', () => {
  const line = (toolCallId: string, kind = 'allow_once') =>
    kiroPermissionAnswerLine({ toolCallId, kind });

  it('keeps each of the four kinds', () => {
    for (const kind of ['allow_once', 'allow_always', 'reject_once', 'reject_always']) {
      expect(line(SHELL_ID, kind)).toBe(
        `[kiro] permission answer: answered (${kind}, run_command)`
      );
    }
    expect(line(SHELL_ID, '')).toContain('(other, ');
  });

  it('says tool for a prefix with a character outside the pattern, or one that is too long', () => {
    expect(line('run command_toolu_bdrk_01AAAA')).toContain(', tool)');
    expect(line('a/b_toolu_bdrk_01AAAA')).toContain(', tool)');
    expect(line('a\nb_toolu_bdrk_01AAAA')).toContain(', tool)');
    expect(line(`${'a'.repeat(65)}_toolu_bdrk_01AAAA`)).toContain(', tool)');
    expect(line(`${'a'.repeat(64)}_toolu_bdrk_01AAAA`)).toContain(`, ${'a'.repeat(64)})`);
    expect(line('turn_approval_11111111-2222')).toContain(', tool)');
    expect(line('')).toContain(', tool)');
  });

  const withMeta = (toolCallId: string, questionMeta: Loose | undefined) =>
    kiroPermissionAnswerLine({ toolCallId, kind: 'allow_once', meta: questionMeta });

  it("uses Kiro's tool id before the id prefix", () => {
    expect(withMeta(PLAIN_ID, meta('run_command'))).toContain(', run_command)');
    expect(withMeta(SHELL_ID, meta('disclose_context'))).toContain(', disclose_context)');
    expect(withMeta(PLAIN_ID, meta('a'.repeat(64)))).toContain(`, ${'a'.repeat(64)})`);
  });

  it('falls back to the id prefix, then to tool, for a tool id that fails the pattern', () => {
    for (const bad of [
      'mcp/server',
      'run command',
      'run_command\n[kiro] fake',
      'a'.repeat(65),
      '',
      42,
      null,
      { name: 'x' },
    ]) {
      expect(withMeta(SHELL_ID, meta(bad))).toContain(', run_command)');
      expect(withMeta(PLAIN_ID, meta(bad))).toContain(', tool)');
    }
  });

  it('falls back to the id prefix, then to tool, with no _meta or no kiro part', () => {
    expect(withMeta(SHELL_ID, undefined)).toContain(', run_command)');
    expect(withMeta(PLAIN_ID, undefined)).toContain(', tool)');
    expect(withMeta(SHELL_ID, {})).toContain(', run_command)');
    expect(withMeta(PLAIN_ID, { kiro: 'run_command' })).toContain(', tool)');
    expect(withMeta(PLAIN_ID, { kiro: null })).toContain(', tool)');
  });

  it('keeps a prefix of letters, digits, _ and -', () => {
    expect(line('Read-File_2_toolu_bdrk_01AAAA')).toContain(', Read-File_2)');
    expect(line('run_command_tooluse_01AAAA')).toContain(', run_command)');
  });
});
