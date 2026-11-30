// Start the real Vite dev server of the app, start one stdio MCP server through
// POST /api/bedrock-aisdk/mcp-status, then restart the dev server. Print whether the first MCP
// child still runs after the restart. Prints one line: MCP_RESTART {...}
//
// Usage: HOME=<temp> node vite-restart.mjs <pidFile>
// Vite cannot start inside the Vitest VM pool, so the test runs this file with node.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const pidFile = process.argv[2];
const mcpConfig = {
  id: 'restart',
  name: 'restart',
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [here('./slow-mcp-server.mjs'), '0', 'modern', pidFile],
  env: {},
};

const readPids = () =>
  existsSync(pidFile) ? readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).map(Number) : [];
const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** True when the process is still alive after `ms` (it had time to stop) */
async function stillAlive(pid, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!isAlive(pid)) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return isAlive(pid);
}

async function check(server) {
  const { port } = server.httpServer.address();
  const response = await fetch(`http://127.0.0.1:${port}/api/bedrock-aisdk/mcp-status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mcpServers: [mcpConfig] }),
  });
  return (await response.json()).servers[0].status;
}

const server = await createServer({
  configFile: here('../../../vite.config.ts'),
  logLevel: 'silent',
  clearScreen: false,
  server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
await server.listen();

const result = { firstCheck: await check(server) };
const [firstPid] = readPids();
result.firstPid = firstPid;

// What `r` in the terminal, or an edit of vite.config.ts, does
await server.restart();
result.aliveAfterRestart = await stillAlive(firstPid);

process.stdout.write(`MCP_RESTART ${JSON.stringify(result)}\n`);
// Kill every MCP child, then end this process (the dev server would keep it alive)
for (const pid of readPids()) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // already gone
  }
}
process.exit(0);
