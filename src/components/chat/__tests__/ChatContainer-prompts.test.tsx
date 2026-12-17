/**
 * Saved prompts in the chat: save one of your messages as a prompt, and use a saved prompt
 * from the "/" menu of the message box or from the + menu.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SavedPrompt } from '../../../db';
import type { UnifiedModel } from '../../../hooks/useAllModels';
import type { UIMessage } from '../../../types/ai-messages';
import ChatContainer from '../ChatContainer';

const chat = vi.hoisted(() => ({
  messages: [] as unknown[],
  sendMessage: vi.fn(),
}));
const savePrompt = vi.hoisted(() => vi.fn(async () => 'new-id'));
const saved = vi.hoisted(() => ({ prompts: [] as SavedPrompt[] }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../hooks/useChat', () => ({
  useChat: () => ({
    messages: chat.messages,
    status: 'idle',
    error: null,
    wasInterrupted: false,
    streamStatus: null,
    sendMessage: chat.sendMessage,
    regenerate: vi.fn(),
    retryLast: vi.fn(),
    forkAndSend: vi.fn(),
    editAndResend: vi.fn(),
    rateMessage: vi.fn(),
    stopGeneration: vi.fn(),
    clearMessages: vi.fn(),
  }),
}));
vi.mock('../../../hooks/useSavedPrompts', () => ({
  useSavedPrompts: () => ({ prompts: saved.prompts, categories: [], isLoading: false }),
}));
vi.mock('../../../services/promptsService', () => ({
  promptsService: { savePrompt, deletePrompt: vi.fn(), importFiles: vi.fn() },
}));

const bedrock = {
  id: 'bedrock-model',
  name: 'bedrock model',
  provider: 'bedrock',
  providerName: 'Amazon Bedrock',
} as UnifiedModel;

const text = (id: string, role: 'user' | 'assistant', body: string, provider = 'bedrock') =>
  ({
    id,
    role,
    parts: [{ type: 'text', text: body }],
    ...(role === 'assistant' && { model: { provider, id: 'm', name: 'm' } }),
  }) as UIMessage;

const prompt = (id: string, name: string, content: string, category = 'default'): SavedPrompt => ({
  id,
  name,
  content,
  category,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const PROMPTS = [
  prompt('p1', 'Code review', 'Review this code for bugs.', 'coding'),
  prompt('p2', 'Table reading', 'Human: rewrite the row.\n<input></input>', 'imported'),
];

const renderChat = () =>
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

const messageBox = () => screen.getByRole('textbox', { name: 'Message' });
const menu = () => screen.queryByRole('listbox', { name: 'Saved prompts' });
const type = (value: string) => fireEvent.change(messageBox(), { target: { value } });

beforeEach(() => {
  chat.messages = [];
  saved.prompts = PROMPTS;
});
afterEach(() => {
  chat.sendMessage.mockReset();
  savePrompt.mockClear();
});

describe('Save a message as a prompt', () => {
  it('saves the text of your message, with the name that you give', async () => {
    chat.messages = [text('u1', 'user', 'first question'), text('a1', 'assistant', 'answer')];
    renderChat();
    // Only under your messages, next to Copy
    const saveButtons = screen.getAllByRole('button', { name: 'Save as prompt' });
    expect(saveButtons).toHaveLength(1);

    fireEvent.click(saveButtons[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Save Prompt' });
    expect(within(dialog).getByText('first question')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Prompt Name'), {
      target: { value: 'My question' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(savePrompt).toHaveBeenCalledWith({
        name: 'My question',
        content: 'first question',
        category: 'default',
      })
    );
    // The chat input stays empty. The dialog closes after the save, and until then it hides the page
    await waitFor(() => expect(messageBox()).toHaveValue(''));
  });

  it('does not save a text two times: it names the prompt that has it', async () => {
    chat.messages = [text('u1', 'user', '  Review this code for bugs. ')];
    renderChat();
    fireEvent.click(screen.getByRole('button', { name: 'Save as prompt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save Prompt' });
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'This text is already saved as Code review.'
    );
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('is there in a Kiro chat too, where Edit is not', () => {
    chat.messages = [text('u1', 'user', 'hello'), text('a1', 'assistant', 'hi', 'kiro')];
    renderChat();
    expect(screen.getByRole('button', { name: 'Save as prompt' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit message' })).not.toBeInTheDocument();
  });
});

describe('The "/" menu of the message box', () => {
  it('lists the saved prompts and puts the selected one in place of the "/" text', async () => {
    renderChat();
    expect(menu()).not.toBeInTheDocument();
    type('/');
    const options = within(menu()!).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('Code review'),
      expect.stringContaining('Table reading'),
    ]);
    expect(messageBox()).toHaveAttribute('aria-activedescendant', options[0].id);
    expect(messageBox()).toHaveAttribute('aria-haspopup', 'listbox');
    expect(messageBox()).toHaveAttribute('aria-autocomplete', 'list');
    expect(screen.getByText(/^2 saved prompts\. Use the Up and Down/)).toHaveAttribute(
      'role',
      'status'
    );

    fireEvent.keyDown(messageBox(), { key: 'ArrowDown' });
    expect(messageBox()).toHaveAttribute('aria-activedescendant', options[1].id);
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(messageBox(), { key: 'Enter' });

    // Enter puts the prompt in the box; it does not send (a send is async: wait for it)
    expect(messageBox()).toHaveValue('Human: rewrite the row.\n<input></input>');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(chat.sendMessage).not.toHaveBeenCalled();
    expect(menu()).not.toBeInTheDocument();
    expect(messageBox()).not.toHaveAttribute('aria-activedescendant');
  });

  it('filters by name and category, and closes when nothing matches', () => {
    renderChat();
    type('/tab');
    expect(within(menu()!).getAllByRole('option')).toHaveLength(1);
    type('/coding');
    expect(within(menu()!).getByRole('option')).toHaveTextContent('Code review');
    type('/etc/hosts');
    expect(menu()).not.toBeInTheDocument();
  });

  it('closes on Escape, keeps the text, and opens again after the "/" goes', () => {
    renderChat();
    type('/co');
    fireEvent.keyDown(messageBox(), { key: 'Escape' });
    expect(menu()).not.toBeInTheDocument();
    expect(messageBox()).toHaveValue('/co');
    type('/cod');
    expect(menu()).not.toBeInTheDocument();
    type('');
    type('/');
    expect(menu()).toBeInTheDocument();
  });

  it('ignores Enter while an input method composes text', () => {
    renderChat();
    type('/');
    // Safari: isComposing is already false, but keyCode is 229
    fireEvent.keyDown(messageBox(), { key: 'Enter', keyCode: 229 });
    expect(messageBox()).toHaveValue('/');
    expect(menu()).toBeInTheDocument();
  });

  it('uses a prompt on a click', () => {
    renderChat();
    type('/');
    fireEvent.click(within(menu()!).getAllByRole('option')[0]);
    expect(messageBox()).toHaveValue('Review this code for bugs.');
  });

  it('does not open with no saved prompts', () => {
    saved.prompts = [];
    renderChat();
    type('/');
    expect(menu()).not.toBeInTheDocument();
    expect(messageBox()).not.toHaveAttribute('aria-controls');
    expect(messageBox()).not.toHaveAttribute('aria-haspopup');
  });
});

describe('The Saved prompts button of the toolbar', () => {
  const openList = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Saved prompts' }));
    return screen.findByRole('listbox');
  };

  it('lists the prompts, filters them, and puts the picked one after the text', async () => {
    const user = userEvent.setup();
    renderChat();
    type('Context:');
    const list = await openList(user);
    expect(within(list).getAllByRole('option')).toHaveLength(2);
    await user.type(screen.getByPlaceholderText('Search prompts...'), 'imported');
    expect(within(list).getAllByRole('option')).toHaveLength(1);
    await user.click(within(list).getByRole('option', { name: /Table reading/ }));
    expect(messageBox()).toHaveValue('Context:\n\nHuman: rewrite the row.\n<input></input>');
  });

  it('does not add a prompt that the message box already has', async () => {
    const user = userEvent.setup();
    renderChat();
    for (let i = 0; i < 3; i += 1) {
      const list = await openList(user);
      await user.click(within(list).getByRole('option', { name: /Code review/ }));
    }
    expect(messageBox()).toHaveValue('Review this code for bugs.');
  });

  it('opens the Saved Prompts dialog from Manage prompts', async () => {
    const user = userEvent.setup();
    renderChat();
    await openList(user);
    await user.click(screen.getByRole('button', { name: 'Manage prompts' }));
    expect(await screen.findByRole('dialog', { name: 'Saved Prompts' })).toBeInTheDocument();
  });

  it('says how to save a prompt when there is none', async () => {
    saved.prompts = [];
    const user = userEvent.setup();
    renderChat();
    await user.click(screen.getByRole('button', { name: 'Saved prompts' }));
    expect(await screen.findByText(/^No saved prompts\./)).toBeInTheDocument();
  });
});
