/**
 * The user picks a model while a slow provider still loads. When the list is complete, the
 * pending default of the new chat must not replace the pick. Also: AppShell follows the
 * preferences that another tab saves.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UnifiedModel } from '../../hooks/useAllModels';
import { conversationService } from '../../services';
import { loadPreferences, saveLastSelectedModel, savePreferences } from '../../utils/preferences';
import AppShell from '../AppShell';

const models = vi.hoisted(() => {
  let loading = true;
  const listeners = new Set<() => void>();
  return {
    isLoading: () => loading,
    setLoading(next: boolean) {
      loading = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
});

const unified = (id: string, name: string): UnifiedModel => ({
  id,
  name,
  provider: 'ollama',
  providerName: 'Ollama',
});
const DEFAULT_MODEL = unified('big', 'Big model');
const PICKED_MODEL = unified('fast', 'Fast model');
const providers = [
  {
    provider: 'ollama' as const,
    providerName: 'Ollama',
    status: 'success' as const,
    models: [DEFAULT_MODEL, PICKED_MODEL],
  },
];

vi.mock('../../hooks/useAllModels', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useAllModels: () => ({
      providers,
      allModels: [],
      isLoading: useSyncExternalStore(models.subscribe, models.isLoading),
      isKiroLoading: false,
      refetch: vi.fn(),
    }),
  };
});
vi.mock('../../hooks/useProviderSelection', () => {
  const selection = { configured: true, enabled: ['ollama'] };
  return { useProviderSelection: () => ({ data: selection }) };
});
vi.mock('../../hooks/useKiroStatus', () => ({ useKiroStatus: vi.fn() }));
vi.mock('../../hooks/useResolvedVisualMode', () => ({ useResolvedVisualMode: () => 'light' }));
vi.mock('../AppLayout', () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../components/sidebar', () => ({
  Sidebar: () => null,
  PreferencesDialog: () => null,
}));
// The model chip and the picker, as the chat input shows them: usable while the lists load
vi.mock('../../components/chat', () => ({
  ChatContainer: ({
    selectedModel,
    onSelectModel,
  }: {
    selectedModel: UnifiedModel | null;
    onSelectModel: (m: UnifiedModel) => void;
  }) => (
    <div>
      <output aria-label="Model chip">{selectedModel?.name ?? 'No model'}</output>
      <button onClick={() => onSelectModel(PICKED_MODEL)}>Pick Fast model</button>
    </div>
  ),
}));

beforeEach(() => {
  localStorage.clear();
  models.setLoading(true);
  // The new chat's default is the last model that the user picked before
  saveLastSelectedModel({ id: DEFAULT_MODEL.id, provider: 'ollama' });
  vi.spyOn(conversationService, 'getLatestMessage').mockResolvedValue(undefined);
  vi.spyOn(conversationService, 'getLatestMessageForProvider').mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('model pick while the model lists load', () => {
  it('keeps the model that the user picked when the slow list finishes', async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    // The default-model lookup of the new chat has finished; the slow provider has not
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    await user.click(screen.getByRole('button', { name: 'Pick Fast model' }));
    expect(screen.getByLabelText('Model chip')).toHaveTextContent('Fast model');

    act(() => models.setLoading(false));
    expect(screen.getByLabelText('Model chip')).toHaveTextContent('Fast model');
  });

  it('keeps the model that the user picked when a slow default lookup ends after the pick', async () => {
    // The lookup of the new chat's default model (a slow storage read) is still running
    let finishLookup: () => void = () => {};
    vi.spyOn(conversationService, 'getLatestMessageForProvider').mockReturnValue(
      new Promise((resolve) => {
        finishLookup = () => resolve(undefined);
      })
    );
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(screen.getByRole('button', { name: 'Pick Fast model' }));
    expect(screen.getByLabelText('Model chip')).toHaveTextContent('Fast model');

    // The lookup reads the saved pick when it ends. Another tab has saved the old default since.
    saveLastSelectedModel({ id: DEFAULT_MODEL.id, provider: 'ollama' });
    await act(async () => {
      finishLookup();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    act(() => models.setLoading(false));
    expect(screen.getByLabelText('Model chip')).toHaveTextContent('Fast model');
  });
});

describe('preferences from another tab', () => {
  it('applies a color theme that another tab saves', async () => {
    render(<AppShell />);
    await act(async () => {
      savePreferences({ ...loadPreferences(), colorTheme: 'cobaltz' });
      window.dispatchEvent(new StorageEvent('storage', { key: 'local-llm-ui-preferences' }));
    });
    expect(document.documentElement.dataset.theme).toBe('cobaltz');
  });
});
