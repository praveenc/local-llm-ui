/**
 * POST /api/kiro/permission: the user's answer to one open Kiro question.
 *
 * The body is `{ requestId, optionId }` (JSON, at most 1 KB). The request id is the server's own
 * random id from the `permission` event, never Kiro's JSON-RPC id. The option must be one that the
 * question lists. 200 on the answer, 404 for an unknown or ended question, 400 otherwise. The route
 * never starts Kiro CLI.
 *
 * Logs: the result. For an accepted answer, also the option kind and the tool name
 * (`kiroPermissionAnswerLog`, the registry's `onAnswered`). The kind is one of the four ACP kinds,
 * else `other`. The tool name is `_meta.kiro.toolId` of the question (`run_command`,
 * `disclose_context`, `mcp_<server>_<tool>`). If it is missing or fails the strict pattern, the
 * tool name is the prefix of Kiro's tool call id (`run_command_toolu_…`), with the same check. Else
 * it is `tool`. Never the question title, an argument, a path, an option id, a request id, or the
 * tool call id.
 */
import type { IncomingMessage, ServerResponse } from 'http';

import {
  KIRO_PERMISSION_BODY_LIMIT,
  parseKiroPermissionAnswer,
} from '../../src/utils/kiroPermissions.ts';
import type { PermissionAnswered, PermissionRegistry } from '../acp/permission-registry.ts';
import { readBodyWithLimit } from '../security.ts';

export const QUESTION_ENDED = 'This question has ended';
export const OPTION_NOT_OFFERED = 'Kiro did not offer this option';

const LOG_KINDS = new Set(['allow_once', 'allow_always', 'reject_once', 'reject_always']);
/** A tool name for the log: letters, digits, `_` and `-`, at most 64 characters */
const LOG_TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
/** The tool part of Kiro's tool call id, with the same characters and length */
const LOG_TOOL = /^([A-Za-z0-9_-]{1,64}?)_tool(?:u|use)_/;

/** Kiro's tool id of the question (`_meta.kiro.toolId`), only if it passes the strict pattern */
function kiroToolId(meta: PermissionAnswered['meta']): string | undefined {
  const kiro: unknown = meta?.kiro;
  if (typeof kiro !== 'object' || kiro === null) return undefined;
  const toolId: unknown = (kiro as Record<string, unknown>).toolId;
  return typeof toolId === 'string' && LOG_TOOL_NAME.test(toolId) ? toolId : undefined;
}

/** The log line of one accepted answer: the option kind and the tool name, nothing more */
export function kiroPermissionAnswerLine({ toolCallId, kind, meta }: PermissionAnswered): string {
  const safeKind = LOG_KINDS.has(kind) ? kind : 'other';
  const tool = kiroToolId(meta) ?? LOG_TOOL.exec(toolCallId)?.[1] ?? 'tool';
  return `[kiro] permission answer: answered (${safeKind}, ${tool})`;
}

/** The registry's `onAnswered` for Kiro */
export function kiroPermissionAnswerLog(answered: PermissionAnswered): void {
  console.log(kiroPermissionAnswerLine(answered));
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export function createKiroPermissionHandler(registry: Pick<PermissionRegistry, 'answer'>) {
  return async function handleKiroPermission(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const body = await readBodyWithLimit(req, res, KIRO_PERMISSION_BODY_LIMIT);
    if (body === null) return;
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      sendJson(res, 400, { error: 'The request body is not valid JSON' });
      return;
    }
    const parsed = parseKiroPermissionAnswer(json);
    if (!parsed.ok) {
      sendJson(res, 400, { error: parsed.error });
      return;
    }
    const result = registry.answer(parsed.value.requestId, parsed.value.optionId);
    // An accepted answer logs its line in the registry's onAnswered (kiroPermissionAnswerLog)
    if (result !== 'answered') console.log(`[kiro] permission answer: ${result}`);
    if (result === 'answered') sendJson(res, 200, { answered: true });
    else if (result === 'unknown') sendJson(res, 404, { error: QUESTION_ENDED });
    else sendJson(res, 400, { error: OPTION_NOT_OFFERED });
  };
}
