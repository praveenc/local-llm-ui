import { describe, expect, it } from 'vitest';

import { validateMCPServerConfig } from '../mcp';
import type { MCPStdioConfig } from '../mcp';

const local = (args: string[]): MCPStdioConfig => ({
  id: 'a',
  name: 'a',
  enabled: true,
  transport: 'stdio',
  command: 'npx',
  args,
  env: {},
});

describe('validateMCPServerConfig', () => {
  it('refuses an argument with ; and names it by number, not by value', () => {
    expect(validateMCPServerConfig(local(['-y', 'pkg;rm']))).toBe(
      'Argument 2 contains characters that the app does not allow'
    );
  });

  it('refuses an empty argument, which npx would take as the package to run', () => {
    expect(validateMCPServerConfig(local(['', '@scope/pkg']))).toBe(
      'Argument 1 is empty. Type a value or remove the field.'
    );
    expect(validateMCPServerConfig(local(['-y', ' ']))).toBe(
      'Argument 2 is empty. Type a value or remove the field.'
    );
  });

  it('names a refused character before an empty argument', () => {
    expect(validateMCPServerConfig(local(['', 'a;b']))).toBe(
      'Argument 2 contains characters that the app does not allow'
    );
  });

  it('takes plain arguments', () => {
    expect(validateMCPServerConfig(local(['-y', '@scope/pkg', '--port=3000']))).toBeNull();
  });

  it('refuses a URL that is not http or https, as the server does', () => {
    const remote = (url: string) =>
      validateMCPServerConfig({ id: 'r', name: 'r', enabled: true, transport: 'http', url });
    expect(remote('ftp://example.com/mcp')).toBe('Only http and https URLs work');
    expect(remote('file:///etc/passwd')).toBe('Only http and https URLs work');
    expect(remote('https://example.com/mcp')).toBeNull();
  });
});
