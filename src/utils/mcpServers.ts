/**
 * Which MCP servers the app may start.
 *
 * Shared by the status check and the chat request. A server that you are still typing (no name,
 * no command, no URL) must never start: a half-typed `npx -y @scope/p` would run whatever package
 * has that name.
 */
import { validateMCPServerConfig } from '../types/mcp.ts';
import type { MCPServerConfig, MCPServersMap, MCPStdioConfig } from '../types/mcp.ts';
import { sanitizeServerName } from './mcpCommand.ts';

/** The window gets this event when the servers should be checked again (Preferences closed) */
export const MCP_SERVERS_CHECK_EVENT = 'mcp-servers-check';

/** The enabled servers that pass `validateMCPServerConfig`, in the order of the map */
export function checkableServers(servers: MCPServersMap | undefined): MCPServerConfig[] {
  return Object.values(servers ?? {}).filter(
    (server) => server.enabled && validateMCPServerConfig(server) === null
  );
}

/** A fixed version: a new release of FetchV2 must not change the app. Test it, then change this. */
export const BUILT_IN_FETCH_VERSION = '2.2.0';
const FETCH_PACKAGE = 'fetchv2-mcp-server';

/**
 * The FetchV2 server that comes with the app (SEC-31). It is not in the user's `mcpServers`, so an
 * app update can change it. With no network, `uvx` tries again for 7 to 12 s, and each chat
 * message waits for that. The two limits make it fail at once, or in 3 s when nothing answers.
 */
export const BUILT_IN_FETCH: MCPStdioConfig = {
  id: 'built-in-fetchv2',
  name: 'FetchV2',
  enabled: true,
  transport: 'stdio',
  command: 'uvx',
  args: [`${FETCH_PACKAGE}@${BUILT_IN_FETCH_VERSION}`],
  env: { UV_HTTP_RETRIES: '0', UV_HTTP_CONNECT_TIMEOUT: '3' },
};

/** The user's own FetchV2 server that is on. Both would give the model the same tools twice. */
export function ownFetchServer(servers: MCPServersMap | undefined): MCPServerConfig | undefined {
  return checkableServers(servers).find(
    (server) =>
      sanitizeServerName(server.name) === sanitizeServerName(BUILT_IN_FETCH.name) ||
      (server.transport === 'stdio' && server.args.some((arg) => arg.includes(FETCH_PACKAGE)))
  );
}

/** Every MCP server of a chat: the built-in one when it is on, then the user's servers */
export function activeMCPServers(prefs: {
  mcpServers?: MCPServersMap;
  builtInFetch: boolean;
}): MCPServerConfig[] {
  const own = checkableServers(prefs.mcpServers);
  return prefs.builtInFetch && !ownFetchServer(prefs.mcpServers) ? [BUILT_IN_FETCH, ...own] : own;
}

/** The error of a server check. The built-in server says how to get the program that it needs. */
export function mcpErrorText({ id, error }: { id: string; error?: string }): string | undefined {
  return id === BUILT_IN_FETCH.id && error === `Command not found: ${BUILT_IN_FETCH.command}`
    ? 'FetchV2 needs uv, and the app did not find it. Install uv, then start the app again from a new terminal. Or turn FetchV2 off in Preferences, MCP Servers.'
    : error;
}

const sortedEntries = (record: Record<string, string> | undefined): Array<[string, string]> =>
  Object.entries(record ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * A string that changes when the way the app starts or reaches a server changes: the transport,
 * the command, arguments and environment of a local server, or the URL and headers of a remote
 * one. The name, the description, and the enabled switch are not part of it. A check result is
 * valid only for the key that it was made with. The order of environment variables and headers
 * does not matter; the order of arguments does.
 */
export function serverConnectionKey(config: MCPServerConfig): string {
  if (config.transport === 'stdio') {
    return JSON.stringify(['stdio', config.command, config.args, sortedEntries(config.env)]);
  }
  return JSON.stringify([config.transport, config.url, sortedEntries(config.headers)]);
}

/** How many tool names the check result lists before it says "and N more" */
const MAX_LISTED_TOOLS = 10;

/** Tool names in one line: the first ones, comma separated, then "and N more" */
export function summarizeToolNames(tools: string[], limit: number = MAX_LISTED_TOOLS): string {
  const listed = tools.slice(0, limit).join(', ');
  const more = tools.length - limit;
  return more > 0 ? `${listed} and ${more} more` : listed;
}
