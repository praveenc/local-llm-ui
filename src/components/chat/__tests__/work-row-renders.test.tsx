/**
 * The work row is memoized. A keystroke in the chat input must not render it again, or each
 * keystroke and each streamed token re-parses the open thinking text of every reply.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { memo } from 'react';

import type { UnifiedModel } from '../../../hooks/useAllModels';
import ChatContainer from '../ChatContainer';

const workRowRenders = vi.hoisted(() => vi.fn());
vi.mock('../../ai-elements/work-row', () => ({
  WorkRow: memo(() => {
    workRowRenders();
    return null;
  }),
}));

const messages = [
  { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Search the web' }] },
  {
    id: 'a1',
    role: 'assistant',
    model: { provider: 'bedrock', id: 'm' },
    parts: [
      { type: 'tool-call', toolCallId: 't1', toolName: 'web_search', args: {}, status: 'done' },
      { type: 'text', text: 'Found it.' },
    ],
  },
];
vi.mock('../../../hooks/useChat', () => ({
  useChat: () => ({
    messages,
    status: 'ready',
    error: null,
    wasInterrupted: false,
    streamStatus: null,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    retryLast: vi.fn(),
    forkAndSend: vi.fn(),
    rateMessage: vi.fn(),
    stopGeneration: vi.fn(),
    clearMessages: vi.fn(),
  }),
}));

const bedrock = {
  id: 'anthropic.claude',
  name: 'Claude',
  provider: 'bedrock',
  providerName: 'Amazon Bedrock',
} as UnifiedModel;

describe('ChatContainer work row', () => {
  it('does not render the work row again while the user types', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatContainer
          providers={[]}
          selectedModel={bedrock}
          onSelectModel={vi.fn()}
          maxTokens={4096}
          setMaxTokens={vi.fn()}
          maxToolSteps={10}
          setMaxToolSteps={vi.fn()}
          thinkingEffort="default"
          setThinkingEffort={vi.fn()}
        />
      </QueryClientProvider>
    );
    const input = screen.getByRole('textbox', { name: 'Message' });
    expect(workRowRenders).toHaveBeenCalled();
    workRowRenders.mockClear();
    await user.type(input, 'abc');
    expect(input).toHaveValue('abc');
    expect(workRowRenders).not.toHaveBeenCalled();
  });
});
