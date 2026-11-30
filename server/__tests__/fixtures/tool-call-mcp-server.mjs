// Test fixture: a stdio MCP server (2026-07-28 protocol) with one tool, `wait`.
//
// Usage: node tool-call-mcp-server.mjs <pidFile> <dir> [serial|hang|list-error]
//
// pidFile: the server appends its pid to this file when it starts.
// dir:     when a `tools/call` comes, the server writes <dir>/call-started. It answers the
//          call when <dir>/release exists.
// serial:  the server handles one request at a time, like many single-threaded servers.
//          A request that comes during a call waits until the call ends.
// hang:    the server never answers `tools/call`.
// list-error: the server answers `tools/list` with an error, and continues to run.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [pidFile, dir, option] = process.argv.slice(2);
appendFileSync(pidFile, `${process.pid}\n`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MODERN_RESULT = {
  _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'tool-call', version: '1.0.0' } },
  resultType: 'complete',
};
const tools = [{ name: 'wait', inputSchema: { type: 'object' } }];

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

async function answer({ method }) {
  if (method === 'server/discover') {
    return {
      result: { ...MODERN_RESULT, supportedVersions: ['2026-07-28'], capabilities: { tools: {} } },
    };
  }
  if (method === 'initialize') {
    return { error: { code: -32022, message: 'connection is serving the 2026-07-28 protocol' } };
  }
  if (method === 'tools/list') {
    if (option === 'list-error') return { error: { code: -32603, message: 'Internal error' } };
    return { result: { ...MODERN_RESULT, tools } };
  }
  if (method === 'tools/call') {
    writeFileSync(join(dir, 'call-started'), '');
    if (option === 'hang') await new Promise(() => {});
    while (!existsSync(join(dir, 'release'))) await wait(20);
    return { result: { ...MODERN_RESULT, content: [{ type: 'text', text: 'done' }] } };
  }
  return { error: { code: -32601, message: 'Method not found' } };
}

let queue = Promise.resolve();
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return; // notifications
  const handle = async () => send({ id: message.id, ...(await answer(message)) });
  if (option === 'serial') queue = queue.then(handle);
  else void handle();
});
