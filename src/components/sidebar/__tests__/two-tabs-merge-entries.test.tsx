import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MCPServerConfig } from '../../../types/mcp';
import type { KiroStatus } from '../../../utils/kiroStatus';
import { PreferencesDialog } from '../PreferencesDialog';

vi.mock('../../../hooks/useKiroStatus', () => ({
  useKiroStatus: () => ({
    status: { state: 'not-installed' } as KiroStatus,
    refresh: vi.fn(),
    isRefreshing: false,
  }),
}));

const KEY = 'local-llm-ui-preferences';
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? '{}');

const server = (id: string, enabled = true): MCPServerConfig => ({
  id,
  name: id,
  enabled,
  transport: 'stdio',
  command: 'node',
  args: [],
  env: {},
});

const renderDialog = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PreferencesDialog open onOpenChange={vi.fn()} onChange={vi.fn()} />
    </QueryClientProvider>
  );

describe('two tabs that change two entries of one field', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the MCP server that a second tab changed', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        mcpServers: { x: server('x'), y: server('y') },
      })
    );
    renderDialog();

    // Tab B turns server y off. Tab A still shows its snapshot from open.
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        mcpServers: { x: server('x'), y: server('y', false) },
      })
    );

    // Tab A turns server x off
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'MCP Servers' }), { button: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Disable server x' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(stored().mcpServers.x.enabled).toBe(false);
    expect(stored().mcpServers.y.enabled).toBe(false);
  });

  it('keeps a server that a second tab added', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ preferredProvider: 'bedrock', mcpServers: { x: server('x') } })
    );
    renderDialog();
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        mcpServers: { x: server('x'), z: server('z') },
      })
    );

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'MCP Servers' }), { button: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Disable server x' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(Object.keys(stored().mcpServers).sort()).toEqual(['x', 'z']);
    expect(stored().mcpServers.x.enabled).toBe(false);
  });

  it('keeps a server that this dialog removed removed', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        mcpServers: { x: server('x'), y: server('y') },
      })
    );
    renderDialog();
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        mcpServers: { x: server('x'), y: server('y', false) },
      })
    );

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'MCP Servers' }), { button: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Remove server x' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(Object.keys(stored().mcpServers)).toEqual(['y']);
    expect(stored().mcpServers.y.enabled).toBe(false);
  });

  it('keeps the thinking effort that a second tab set for another provider', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        thinkingEffortByProvider: { anthropic: 'low' },
      })
    );
    renderDialog();
    localStorage.setItem(
      KEY,
      JSON.stringify({
        preferredProvider: 'bedrock',
        thinkingEffortByProvider: { anthropic: 'low', ollama: 'high' },
      })
    );

    const trigger = screen.getByLabelText('Default thinking (Amazon Bedrock)');
    // jsdom lacks the pointer APIs that Radix Select uses, so open it with the keyboard
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(screen.getByRole('option', { name: 'High' }));

    expect(stored().thinkingEffortByProvider).toEqual({
      anthropic: 'low',
      ollama: 'high',
      bedrock: 'high',
    });
  });
});
