// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { validateUrlSecurity } from '../mcp-manager.ts';

describe('validateUrlSecurity (SEC-03)', () => {
  it.each([
    'http://localhost:3000/mcp',
    'http://127.0.0.1/mcp',
    'http://127.0.0.2/mcp',
    'http://2130706433/mcp',
    'http://0/mcp',
    'http://0.0.0.0/mcp',
    'http://[::1]/mcp',
    'http://[::]/mcp',
    'http://[::ffff:127.0.0.1]/mcp',
    'http://10.0.0.1/mcp',
    'http://192.168.1.1/mcp',
    'http://[fd00::1]/mcp',
    'http://[fe80::1]/mcp',
    'http://169.254.169.254/latest',
  ])('blocks %s', (url) => {
    expect(() => validateUrlSecurity(url)).toThrow('[MCP Security]');
  });

  it.each([
    'https://mcp.example.com/mcp',
    'http://8.8.8.8/mcp',
    'http://[2001:db8::1]/mcp',
    'http://[fc::1]/mcp',
  ])('allows %s', (url) => {
    expect(() => validateUrlSecurity(url)).not.toThrow();
  });
});
