import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ChatContainer from '../../chat/ChatContainer';
import {
  PromptInput,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputTextarea,
  usePromptInputAttachments,
} from '../prompt-input';

vi.mock('../../../hooks/useChat', () => ({
  useChat: () => ({
    messages: [],
    status: 'ready',
    error: null,
    metadata: null,
    cumulativeUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    wasInterrupted: false,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    retryLast: vi.fn(),
    forkAndSend: vi.fn(),
    stopGeneration: vi.fn(),
    clearMessages: vi.fn(),
    resetUsage: vi.fn(),
  }),
}));

const file = (name: string, type: string, size = 10) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

const pick = (files: File[]) => {
  const input = screen.getByLabelText('Upload files');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  fireEvent.change(input);
};

const renderInput = () => {
  render(
    <PromptInput onSubmit={vi.fn()} checkFiles={(incoming) => ({ accepted: incoming, errors: [] })}>
      <PromptInputAttachments>
        {(attachment) => <PromptInputAttachment data={attachment} />}
      </PromptInputAttachments>
      <PromptInputTextarea />
    </PromptInput>
  );
};

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
});

describe('drops outside the composer', () => {
  it('stops the browser from opening a file dropped elsewhere, without attaching it', () => {
    renderInput();
    const dataTransfer = { types: ['Files'], files: [file('ok.pdf', 'application/pdf')] };
    const drop = createEvent.drop(document.body, { dataTransfer });
    fireEvent(document.body, drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(screen.queryByText('ok.pdf')).toBeNull();
  });
});

/** Two adds in one event, with no render between them */
function AddTwo() {
  const attachments = usePromptInputAttachments();
  return (
    <button
      type="button"
      onClick={() => {
        attachments.add([file('a.pdf', 'application/pdf')]);
        attachments.add([file('b.pdf', 'application/pdf')]);
      }}
    >
      Add two
    </button>
  );
}

describe('attachment limits and submit', () => {
  it('checks a second add before the next render against the first one', () => {
    const onError = vi.fn();
    // At most one file
    render(
      <PromptInput
        onSubmit={vi.fn()}
        onError={onError}
        checkFiles={(incoming, existing) =>
          existing.length + incoming.length > 1
            ? { accepted: [], errors: ['Only one file.'] }
            : { accepted: incoming, errors: [] }
        }
      >
        <PromptInputAttachments>
          {(attachment) => <PromptInputAttachment data={attachment} />}
        </PromptInputAttachments>
        <AddTwo />
      </PromptInput>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add two' }));
    expect(screen.getByText('a.pdf')).toBeInTheDocument();
    expect(screen.queryByText('b.pdf')).toBeNull();
    expect(onError).toHaveBeenCalledWith('Only one file.');
  });

  it('keeps a file that is added while the message is sent', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('no blob')));
    try {
      const onSubmit = vi.fn();
      render(
        <PromptInput
          onSubmit={onSubmit}
          checkFiles={(incoming) => ({ accepted: incoming, errors: [] })}
        >
          <PromptInputAttachments>
            {(attachment) => <PromptInputAttachment data={attachment} />}
          </PromptInputAttachments>
          <PromptInputTextarea />
        </PromptInput>
      );
      pick([file('sent.pdf', 'application/pdf')]);
      fireEvent.submit(screen.getByRole('textbox').closest('form')!);
      pick([file('later.pdf', 'application/pdf')]);
      await vi.waitFor(() => expect(onSubmit).toHaveBeenCalled());
      await act(async () => {});
      expect(onSubmit.mock.calls[0][0].files.map((f: { filename: string }) => f.filename)).toEqual([
        'sent.pdf',
      ]);
      expect(screen.queryByText('sent.pdf')).toBeNull();
      expect(screen.getByText('later.pdf')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('remove attachment buttons', () => {
  it('composer chip button shows on keyboard focus and touch, and the thumbnail hides', () => {
    renderInput();
    pick([file('ok.pdf', 'application/pdf')]);
    const button = screen.getByRole('button', { name: 'Remove attachment' });
    expect(button).toHaveClass('focus-visible:opacity-100', 'pointer-coarse:opacity-100');
    expect(button.previousElementSibling).toHaveClass('group-focus-within:opacity-0');
  });
});

describe('ChatContainer file error', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a newer error for its full 5 seconds', () => {
    vi.useFakeTimers();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatContainer
          providers={[]}
          selectedModel={null}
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
    pick([file('first.zip', 'application/zip')]);
    act(() => vi.advanceTimersByTime(3000));
    pick([file('second.zip', 'application/zip')]);
    act(() => vi.advanceTimersByTime(2500));
    expect(
      screen.getByText('second.zip is not a file type that the app can send.')
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2500));
    expect(screen.queryByText('second.zip is not a file type that the app can send.')).toBeNull();
  });
});
