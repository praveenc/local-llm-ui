import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KiroSignInOptions, KiroSignInPhase } from '../../../hooks/useKiroSignIn';
import { kiroService } from '../../../services/kiro';
import type { KiroStatus } from '../../../utils/kiroStatus';
import type { KiroUsage } from '../../../utils/kiroUsage';
import { MCP_SERVERS_CHECK_EVENT } from '../../../utils/mcpServers';
import { DEFAULT_INSTRUCTIONS, PREFERENCES_CHANGED_EVENT } from '../../../utils/preferences';
import { PreferencesDialog } from '../PreferencesDialog';

const kiro = vi.hoisted(() => ({
  status: undefined as KiroStatus | undefined,
  refresh: vi.fn(),
  isRefreshing: false,
  setFolder: vi.fn(),
}));
vi.mock('../../../hooks/useKiroStatus', () => ({
  useKiroStatus: () => kiro,
}));

// The provider choice (SEC-25): every provider on unless a test turns some off
const providerChoice = vi.hoisted(() => ({
  enabled: [] as string[],
  save: vi.fn(),
}));
vi.mock('../../../hooks/useProviderSelection', () => ({
  useEnabledProviders: () => providerChoice.enabled,
  useSaveProviderSelection: () => providerChoice.save,
}));
// The dialog reads the server list afresh before each switch
vi.mock('../../../services/providers', () => ({
  getProviderSelection: async () => ({ configured: true, enabled: providerChoice.enabled }),
}));

const kiroUsage = vi.hoisted(() => ({ value: undefined as KiroUsage | null | undefined }));
vi.mock('../../../hooks/useKiroUsage', () => ({
  useKiroUsage: () => kiroUsage.value,
}));

const signIn = vi.hoisted(() => ({
  phase: 'idle' as KiroSignInPhase,
  code: undefined as string | undefined,
  url: undefined as string | undefined,
  message: undefined as string | undefined,
  start: vi.fn(),
  cancel: vi.fn(),
  reset: vi.fn(),
  signOut: vi.fn(),
  isSigningOut: false,
  signOutError: undefined as string | undefined,
  /** The callbacks that the dialog gave the hook in its last render */
  options: {} as KiroSignInOptions,
}));
vi.mock('../../../hooks/useKiroSignIn', () => ({
  useKiroSignIn: (options: KiroSignInOptions = {}) => {
    signIn.options = options;
    return signIn;
  },
}));

const STORAGE_KEY = 'local-llm-ui-preferences';

const resetSignIn = () => {
  signIn.phase = 'idle';
  signIn.code = undefined;
  signIn.url = undefined;
  signIn.message = undefined;
  signIn.isSigningOut = false;
  signIn.signOutError = undefined;
  signIn.start.mockReset();
  signIn.cancel.mockReset();
  signIn.reset.mockReset();
  signIn.signOut.mockReset();
};

const renderDialog = (stored: Record<string, unknown>) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  const onSave = vi.fn();
  const onOpenChange = vi.fn();
  const ui = () => <PreferencesDialog open onOpenChange={onOpenChange} onChange={onSave} />;
  const result = render(ui());
  // A new element each time, so that React renders again
  return { onSave, onOpenChange, rerender: () => result.rerender(ui()) };
};

const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');

const ALL_ON = [
  'ollama',
  'lmstudio',
  'bedrock',
  'kiro',
  'anthropic',
  'bedrock-mantle',
  'cerebras',
  'groq',
  'openrouter',
];

beforeEach(() => {
  providerChoice.enabled = [...ALL_ON];
  providerChoice.save.mockReset();
  providerChoice.save.mockImplementation(async (enabled: string[]) => {
    providerChoice.enabled = enabled;
    return { configured: true, enabled };
  });
});

describe('PreferencesDialog providers', () => {
  beforeEach(() => {
    localStorage.clear();
    kiro.status = { state: 'not-installed' };
    kiro.refresh.mockReset();
    kiro.isRefreshing = false;
  });

  it('disables providers that have no API key', () => {
    renderDialog({ anthropicApiKey: 'sk-ant' });
    expect(screen.getByRole('radio', { name: /Groq/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /OpenRouter/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Anthropic/ })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /Amazon Bedrock/ })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /Ollama/ })).toBeEnabled();
  });

  it('saves the chosen provider', () => {
    const { onSave } = renderDialog({ preferredProvider: 'anthropic', anthropicApiKey: 'sk-ant' });
    fireEvent.click(screen.getByRole('radio', { name: /Amazon Bedrock/ }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ preferredProvider: 'bedrock' }));
    expect(stored().preferredProvider).toBe('bedrock');
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });

  it('offers Free models only for OpenRouter once its key is set, and saves it at once', () => {
    renderDialog({});
    expect(screen.queryByRole('switch', { name: /Free models only/ })).not.toBeInTheDocument();

    cleanup();
    localStorage.clear();
    const { onSave } = renderDialog({ openrouterApiKey: 'or-key' });
    const freeOnly = screen.getByRole('switch', { name: /Free models only/ });
    expect(freeOnly).not.toBeChecked();
    fireEvent.click(freeOnly);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ openrouterFreeOnly: true }));
    expect(stored().openrouterFreeOnly).toBe(true);
    expect(stored().openrouterApiKey).toBe('or-key');
  });

  it('enables a provider once its key is added in its row', () => {
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    const groq = screen.getByRole('radio', { name: /Groq/ });
    expect(groq).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Add key \(Groq\)/ }));
    fireEvent.change(screen.getByLabelText('Groq API key'), { target: { value: ' gsk_1 ' } });
    expect(groq).toBeEnabled();

    // Choosing the provider saves at once, with the key typed before it
    fireEvent.click(groq);
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ preferredProvider: 'groq', groqApiKey: 'gsk_1' })
    );
  });

  it('shows the region field only for Bedrock Mantle', () => {
    renderDialog({});
    fireEvent.click(screen.getByRole('button', { name: /Add key \(Bedrock Mantle\)/ }));
    expect(screen.getByLabelText('Region')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add key \(Cerebras\)/ }));
    expect(screen.queryByLabelText('Region')).not.toBeInTheDocument();
  });

  it('does not save while the default provider has no API key', () => {
    const { onSave } = renderDialog({ preferredProvider: 'groq', groqApiKey: 'gsk_1' });
    fireEvent.click(screen.getByRole('button', { name: /Edit key \(Groq\)/ }));
    const key = screen.getByLabelText('Groq API key');
    fireEvent.change(key, { target: { value: '' } });
    fireEvent.blur(key);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Add an API key for Groq');
    expect(screen.getByRole('status')).toHaveTextContent('Not saved');

    // A provider that needs no key makes the change valid, and both parts save
    fireEvent.click(screen.getByRole('radio', { name: /Amazon Bedrock/ }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ preferredProvider: 'bedrock', groqApiKey: '' })
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('saves other settings while the stored default has no API key', () => {
    const { onSave } = renderDialog({ preferredProvider: 'groq' });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ contentDensity: 'compact' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(stored()).toMatchObject({ contentDensity: 'compact', preferredProvider: 'groq' });
  });

  it('saves a typed key when you stop typing, and not on each letter', async () => {
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('button', { name: /Add key \(Groq\)/ }));
    fireEvent.change(screen.getByLabelText('Groq API key'), { target: { value: 'gsk_2' } });
    expect(onSave).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ groqApiKey: 'gsk_2' }))
    );
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('shows Default thinking only on the selected provider row', () => {
    renderDialog({ preferredProvider: 'bedrock' });
    expect(screen.getByLabelText('Default thinking (Amazon Bedrock)')).toHaveTextContent('Default');
    expect(screen.getAllByText('Default thinking')).toHaveLength(1);

    fireEvent.click(screen.getByRole('radio', { name: /Ollama/ }));
    expect(screen.getByLabelText('Default thinking (Ollama)')).toBeInTheDocument();

    // LM Studio does not send a thinking effort, so it has no row
    fireEvent.click(screen.getByRole('radio', { name: /LM Studio/ }));
    expect(screen.queryByText('Default thinking')).not.toBeInTheDocument();
  });

  it('saves the default thinking effort for the provider', () => {
    const { onSave } = renderDialog({
      preferredProvider: 'bedrock',
      thinkingEffortByProvider: { anthropic: 'low' },
    });
    const trigger = screen.getByLabelText('Default thinking (Amazon Bedrock)');
    // jsdom lacks the pointer APIs that Radix Select uses, so open it with the keyboard
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(screen.getByRole('option', { name: 'High' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        thinkingEffortByProvider: { anthropic: 'low', bedrock: 'high' },
      })
    );
  });
});

describe('PreferencesDialog Kiro', () => {
  beforeEach(() => {
    resetSignIn();
    localStorage.clear();
    kiro.status = { state: 'not-installed' };
    kiro.refresh.mockReset();
    kiro.isRefreshing = false;
    kiroUsage.value = undefined;
  });

  const signedIn = (): KiroStatus => ({
    state: 'signed-in',
    path: '~/.local/bin/kiro-cli',
    version: '3.6.1',
    account: { type: 'builder-id', email: 'dev@example.com' },
  });

  it('shows the plan and the credits of the account in the signed-in Kiro row', () => {
    kiro.status = signedIn();
    kiroUsage.value = {
      planName: 'KIRO POWER',
      resetDate: '2026-12-01',
      credits: { used: 1250, limit: 10000, percentage: 12, overages: 0, hasLimit: true },
      overagesEnabled: false,
    };
    renderDialog({});
    expect(
      screen.getByText('Kiro Power · 1,250 of 10,000 credits used · resets 1 Dec')
    ).toBeInTheDocument();
  });

  it('shows no credits line while they load, when Kiro cannot tell, or when signed out', () => {
    kiro.status = signedIn();
    for (const value of [undefined, null]) {
      kiroUsage.value = value;
      renderDialog({});
      expect(screen.queryByText(/credits used/)).not.toBeInTheDocument();
      cleanup();
    }
    kiro.status = { state: 'signed-out', path: '~/.local/bin/kiro-cli', version: '3.6.1' };
    renderDialog({});
    expect(screen.queryByText(/credits used/)).not.toBeInTheDocument();
  });

  it('has no Kiro row when kiro-cli is not installed or the status is not known', () => {
    renderDialog({});
    expect(screen.queryByRole('radio', { name: /Kiro/ })).not.toBeInTheDocument();
    cleanup();
    kiro.status = undefined;
    renderDialog({});
    expect(screen.queryByRole('radio', { name: /Kiro/ })).not.toBeInTheDocument();
  });

  it('shows a signed-in account and lets you choose Kiro as the default provider', () => {
    kiro.status = {
      state: 'signed-in',
      path: '~/.local/bin/kiro-cli',
      version: '3.5.0',
      account: { type: 'identity-center', email: 'dev@example.com' },
    };
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    const group = screen.getByRole('group', { name: 'AWS and local' });
    const names = within(group)
      .getAllByRole('radio')
      .map((radio) => radio.getAttribute('id'));
    expect(names).toEqual([
      'provider-bedrock',
      'provider-kiro',
      'provider-lmstudio',
      'provider-ollama',
    ]);

    expect(screen.getByText('Signed in')).toBeInTheDocument();
    expect(
      screen.getByText('dev@example.com · IAM Identity Center · Kiro CLI 3.5.0')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check again/ })).not.toBeInTheDocument();

    const radio = screen.getByRole('radio', { name: /Kiro/ });
    expect(radio).toBeEnabled();
    fireEvent.click(radio);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ preferredProvider: 'kiro' }));
    expect(stored().preferredProvider).toBe('kiro');
    // Kiro's Default thinking row offers Max, and no Minimal (Kiro has no such level)
    const trigger = screen.getByLabelText('Default thinking (Kiro)');
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Default',
      'Off',
      'Low',
      'Medium',
      'High',
      'XHigh',
      'Max',
    ]);
    fireEvent.click(screen.getByRole('option', { name: 'Max' }));
    expect(stored().thinkingEffortByProvider).toEqual({ kiro: 'max' });
  });

  it('offers no Max on the Default thinking row of other providers', () => {
    renderDialog({ preferredProvider: 'bedrock' });
    const trigger = screen.getByLabelText('Default thinking (Amazon Bedrock)');
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.queryByRole('option', { name: 'Max' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Minimal' })).toBeInTheDocument();
  });

  it('leaves out the email when the account has none', () => {
    kiro.status = {
      state: 'signed-in',
      path: '~/.local/bin/kiro-cli',
      version: '3.5.0',
      account: { type: 'api-key' },
    };
    renderDialog({});
    expect(screen.getByText('API key · Kiro CLI 3.5.0')).toBeInTheDocument();
  });

  it('tells you to sign in when signed out, and checks again on request', () => {
    kiro.status = { state: 'signed-out', path: '~/.local/bin/kiro-cli', version: '3.5.0' };
    renderDialog({});
    expect(screen.getByText('Not signed in')).toBeInTheDocument();
    expect(
      screen.getByText(/Sign in with AWS Builder ID or IAM Identity Center\./)
    ).toBeInTheDocument();
    expect(screen.getByText('kiro-cli login')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in (Kiro)' })).toBeEnabled();
    // Signed out, Kiro can be picked: the app then asks you to sign in
    expect(screen.getByRole('radio', { name: /Kiro/ })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Check again (Kiro)' }));
    expect(kiro.refresh).toHaveBeenCalledTimes(1);
  });

  it('disables Check again while it checks', () => {
    kiro.status = { state: 'signed-out', path: '~/.local/bin/kiro-cli', version: '3.5.0' };
    kiro.isRefreshing = true;
    renderDialog({});
    const button = screen.getByRole('button', { name: 'Check again (Kiro)' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Checking…');
  });

  it('asks you to update an unsupported Kiro CLI', () => {
    kiro.status = { state: 'unsupported', path: '~/.local/bin/kiro-cli', version: '2.37.1' };
    renderDialog({});
    expect(screen.getByText('Update needed')).toBeInTheDocument();
    expect(screen.getByText(/Kiro CLI 2\.37\.1 is not supported/)).toBeInTheDocument();
    expect(screen.getByText('kiro-cli update')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Kiro/ })).toBeDisabled();
  });

  it('shows why kiro-cli cannot run', () => {
    kiro.status = { state: 'error', path: '~/bin/kiro-cli', message: 'spawn EACCES' };
    renderDialog({});
    expect(screen.getByText('Cannot run')).toBeInTheDocument();
    expect(screen.getByText('~/bin/kiro-cli')).toBeInTheDocument();
    expect(screen.getByText(/spawn EACCES/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Kiro/ })).toBeDisabled();
  });

  it('saves other settings while Kiro is the default provider and is signed out', () => {
    kiro.status = { state: 'signed-out', path: '~/.local/bin/kiro-cli', version: '3.5.0' };
    const { onSave } = renderDialog({ preferredProvider: 'kiro' });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ contentDensity: 'compact' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(stored().contentDensity).toBe('compact');
    // The default does not change
    expect(stored().preferredProvider).toBe('kiro');
  });

  it('does not make Kiro the default when the sign-in ends and Kiro is still not ready', () => {
    resetSignIn();
    kiro.status = { state: 'signed-out', path: '~/.local/bin/kiro-cli', version: '3.5.0' };
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    // The pick opens the sign-in form. Continue saves the sign-in method, and not the default.
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(stored().preferredProvider).toBe('bedrock');
    onSave.mockClear();

    // The hook ends the sign-in with a status that is not ready: the save runs and refuses
    const stillSignedOut: KiroStatus = {
      state: 'signed-out',
      path: '~/.local/bin/kiro-cli',
      version: '3.5.0',
    };
    act(() => signIn.options.onSignedIn?.(stillSignedOut));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Not saved. Sign in to Kiro, or choose a different default provider.'
    );
    expect(screen.getByRole('status')).toHaveTextContent('Not saved');
    expect(onSave).not.toHaveBeenCalled();
    expect(stored().preferredProvider).toBe('bedrock');
  });

  it('saves an MCP server change while the stored default has no API key', () => {
    resetSignIn();
    const server = {
      id: 'x',
      name: 'x',
      enabled: true,
      transport: 'stdio',
      command: 'node',
      args: [],
      env: {},
    };
    const { onSave } = renderDialog({ preferredProvider: 'groq', mcpServers: { x: server } });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'MCP Servers' }), { button: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Disable server x' }));
    // An MCP change saves when you stop typing, or on Done
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onSave).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(stored().mcpServers.x.enabled).toBe(false);
    expect(stored().preferredProvider).toBe('groq');
  });

  describe('defaults for new chats (D6, D9)', () => {
    const lists = {
      mode: {
        id: 'mode',
        name: 'Mode',
        category: 'mode',
        currentValue: 'agent-a',
        values: [
          { value: 'agent-a', name: 'Agent A' },
          { value: 'agent-b', name: 'Agent B' },
        ],
      },
      options: [],
    };

    const loadLists = async (sessionOptions: unknown) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ models: [], sessionOptions }),
        })
      );
      await kiroService.getModels();
    };

    let consoleError: MockInstance<typeof console.error>;

    beforeEach(async () => {
      consoleError = vi.spyOn(console, 'error');
      await loadLists(lists);
    });

    afterEach(async () => {
      // Unmount first: the next call changes the store that KiroDefaultAgent reads
      cleanup();
      await loadLists(undefined);
      vi.unstubAllGlobals();
      const actWarnings = consoleError.mock.calls.filter((call) =>
        String(call[0]).includes('not wrapped in act')
      );
      consoleError.mockRestore();
      expect(actWarnings).toHaveLength(0);
    });

    it('shows the folder and the default agent in the signed-in Kiro row', () => {
      kiro.status = signedIn();
      renderDialog({});
      expect(
        screen.getByRole('textbox', { name: 'Folder for new Kiro chats' })
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Default agent/ })).toHaveTextContent(
        "Kiro's default"
      );
    });

    it('shows neither while Kiro is signed out or not installed', () => {
      kiro.status = { state: 'signed-out', path: '~/.local/bin/kiro-cli', version: '3.6.1' };
      renderDialog({});
      expect(screen.queryByText('Folder for new Kiro chats')).not.toBeInTheDocument();
      expect(screen.queryByText('Default agent')).not.toBeInTheDocument();
      cleanup();
      kiro.status = { state: 'not-installed' };
      renderDialog({});
      expect(screen.queryByText('Default agent')).not.toBeInTheDocument();
    });

    it("stores the picked agent at once, and removes it for Kiro's default", async () => {
      kiro.status = signedIn();
      renderDialog({});
      fireEvent.click(screen.getByRole('button', { name: /Default agent/ }));
      fireEvent.click(await screen.findByRole('option', { name: /Agent B/ }));
      await waitFor(() => expect(stored().kiroDefaultAgent).toBe('agent-b'));

      fireEvent.click(screen.getByRole('button', { name: /Default agent/ }));
      fireEvent.click(await screen.findByRole('option', { name: /Kiro's default/ }));
      await waitFor(() => expect(stored()).not.toHaveProperty('kiroDefaultAgent'));
    });

    it('says Saved in the footer when the folder saves (S12)', async () => {
      kiro.status = signedIn();
      const save = vi
        .spyOn(kiroService, 'setWorkspaceDir')
        .mockResolvedValue({ path: '~/work', isDefault: false });
      try {
        renderDialog({});
        const footer = screen.getByText('Changes save automatically.');
        const folder = screen.getByRole('textbox', { name: 'Folder for new Kiro chats' });
        fireEvent.change(folder, { target: { value: '~/work' } });
        fireEvent.keyDown(folder, { key: 'Enter' });
        await waitFor(() => expect(footer).toHaveTextContent('Saved'));
        expect(save).toHaveBeenCalledWith('~/work');
      } finally {
        save.mockRestore();
      }
    });

    it('does not say Saved or Not saved in the footer when the folder is refused', async () => {
      kiro.status = signedIn();
      const save = vi
        .spyOn(kiroService, 'setWorkspaceDir')
        .mockRejectedValue(new Error('This folder does not exist.'));
      try {
        renderDialog({});
        const footer = screen.getByText('Changes save automatically.');
        const folder = screen.getByRole('textbox', { name: 'Folder for new Kiro chats' });
        fireEvent.change(folder, { target: { value: '~/missing' } });
        fireEvent.keyDown(folder, { key: 'Enter' });
        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Not saved. This folder does not exist.'
        );
        expect(footer).toHaveTextContent('Changes save automatically.');
        expect(footer).not.toHaveTextContent('Saved');
      } finally {
        save.mockRestore();
      }
    });

    it('names a stored agent that Kiro does not list any more', () => {
      kiro.status = signedIn();
      renderDialog({ kiroDefaultAgent: 'agent-gone' });
      expect(screen.getByText("This agent is no longer in Kiro's list.")).toBeInTheDocument();
    });
  });
});

describe('PreferencesDialog Kiro sign-in', () => {
  const SIGNED_OUT: KiroStatus = {
    state: 'signed-out',
    path: '~/.local/bin/kiro-cli',
    version: '3.6.0',
  };
  const SIGNED_IN: KiroStatus = {
    state: 'signed-in',
    path: '~/.local/bin/kiro-cli',
    version: '3.6.0',
    account: { type: 'builder-id', email: 'dev@example.com' },
  };

  beforeEach(() => {
    resetSignIn();
    localStorage.clear();
    kiro.status = SIGNED_OUT;
    kiro.refresh.mockReset();
    kiro.isRefreshing = false;
  });

  const openForm = () => fireEvent.click(screen.getByRole('button', { name: 'Sign in (Kiro)' }));

  const chooseIdentityCenter = () => {
    const trigger = screen.getByLabelText('Sign-in method');
    // jsdom lacks the pointer APIs that Radix Select uses, so open it with the keyboard
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(screen.getByRole('option', { name: 'IAM Identity Center' }));
  };

  it('opens the form with Builder ID selected', () => {
    renderDialog({});
    expect(screen.queryByLabelText('Sign-in method')).not.toBeInTheDocument();
    openForm();
    expect(screen.getByLabelText('Sign-in method')).toHaveTextContent('AWS Builder ID');
    expect(screen.queryByLabelText('Start URL')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('starts a Builder ID sign-in and keeps the method', () => {
    renderDialog({});
    openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).toHaveBeenCalledWith({ method: 'builder-id' });
    expect(stored().kiroSignIn).toEqual({ method: 'builder-id' });
  });

  it('asks for the start URL and the Region for IAM Identity Center, and checks them', () => {
    renderDialog({});
    openForm();
    chooseIdentityCenter();
    const url = screen.getByLabelText('Start URL');
    const region = screen.getByLabelText('Region');
    expect(url).toHaveAttribute('placeholder', 'https://my-company.awsapps.com/start');
    expect(region).toHaveAttribute('placeholder', 'us-east-1');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).not.toHaveBeenCalled();
    expect(url).toHaveAccessibleDescription(/Enter the start URL of your IAM Identity Center/);
    expect(region).toHaveAccessibleDescription('Enter a Region, for example us-east-1');

    fireEvent.change(url, { target: { value: 'https://evil.example/start' } });
    fireEvent.change(region, { target: { value: 'us-east-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).not.toHaveBeenCalled();
    expect(region).not.toHaveAccessibleDescription(/Region/);

    fireEvent.change(url, { target: { value: ' https://my-company.awsapps.com/start ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).toHaveBeenCalledWith({
      method: 'identity-center',
      startUrl: 'https://my-company.awsapps.com/start',
      region: 'us-east-1',
    });
    expect(stored().kiroSignIn).toEqual({
      method: 'identity-center',
      startUrl: 'https://my-company.awsapps.com/start',
      region: 'us-east-1',
    });
  });

  it('sends and keeps the start URL in its normalized form', () => {
    renderDialog({});
    openForm();
    chooseIdentityCenter();
    fireEvent.change(screen.getByLabelText('Start URL'), {
      target: { value: 'https://My-Company.AWSAPPS.com' },
    });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'eu-west-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).toHaveBeenCalledWith({
      method: 'identity-center',
      startUrl: 'https://my-company.awsapps.com/',
      region: 'eu-west-1',
    });
    expect(stored().kiroSignIn.startUrl).toBe('https://my-company.awsapps.com/');
  });

  it('refuses a start URL with a hidden character', () => {
    renderDialog({});
    openForm();
    chooseIdentityCenter();
    fireEvent.change(screen.getByLabelText('Start URL'), {
      target: { value: 'https://my-company.awsapps.com/\u202Estart' },
    });
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'eu-west-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).not.toHaveBeenCalled();
  });

  it('starts the form with the method that you used last', () => {
    renderDialog({
      kiroSignIn: {
        method: 'identity-center',
        startUrl: 'https://my-company.awsapps.com/start',
        region: 'eu-west-1',
      },
    });
    openForm();
    expect(screen.getByLabelText('Sign-in method')).toHaveTextContent('IAM Identity Center');
    expect(screen.getByLabelText('Start URL')).toHaveValue('https://my-company.awsapps.com/start');
    expect(screen.getByLabelText('Region')).toHaveValue('eu-west-1');
  });

  it('closes the form with Cancel and does not start', () => {
    renderDialog({});
    openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Sign-in method')).not.toBeInTheDocument();
    expect(signIn.start).not.toHaveBeenCalled();
  });

  it('shows the code and the sign-in link while it waits', () => {
    signIn.phase = 'waiting';
    signIn.code = 'FVVW-JCBH';
    signIn.url = 'https://view.awsapps.com/start/#/device?user_code=FVVW-JCBH';
    renderDialog({});
    expect(
      screen.getByText('Approve the sign-in in the new browser tab. Check that it shows this code:')
    ).toBeInTheDocument();
    const code = screen.getByText('FVVW-JCBH');
    expect(code).toHaveClass('font-mono', 'text-base', 'font-semibold', 'tracking-wider');
    const link = screen.getByRole('link', { name: 'Open sign-in page' });
    expect(link).toHaveAttribute('href', signIn.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(code.closest('[aria-live="polite"]')).not.toBeNull();
    // One sign-in at a time
    expect(screen.getByRole('button', { name: 'Sign in (Kiro)' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signIn.cancel).toHaveBeenCalledTimes(1);
  });

  it('says that the sign-in starts', () => {
    signIn.phase = 'starting';
    renderDialog({});
    expect(screen.getByText('Starting the sign-in…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signIn.cancel).toHaveBeenCalledTimes(1);
  });

  it('shows an error, and Try again goes back to the form', () => {
    signIn.phase = 'error';
    signIn.message = 'Sign-in timed out';
    signIn.reset.mockImplementation(() => {
      signIn.phase = 'idle';
    });
    renderDialog({});
    const message = screen.getByText('Sign-in timed out');
    expect(message).toHaveClass('text-destructive');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(signIn.reset).toHaveBeenCalled();
    expect(screen.getByLabelText('Sign-in method')).toBeInTheDocument();
  });

  it('closes an error with Close', () => {
    signIn.phase = 'error';
    signIn.message = 'Already signed in';
    signIn.reset.mockImplementation(() => {
      signIn.phase = 'idle';
    });
    const { rerender } = renderDialog({});
    // The dialog has its own Close button, so look inside the error panel
    const panel = screen.getByRole('alert').parentElement as HTMLElement;
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(signIn.reset).toHaveBeenCalled();
    // The real hook renders again by itself; the mock needs a push
    rerender();
    expect(screen.queryByText('Already signed in')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Sign-in method')).not.toBeInTheDocument();
  });

  it('opens the sign-in when you pick Kiro while signed out, and does not save the choice', () => {
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    expect(screen.getByLabelText('Sign-in method')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
    expect(stored().preferredProvider).toBe('bedrock');
    expect(screen.getByRole('radio', { name: /Amazon Bedrock/ })).toBeChecked();
  });

  /** The hook ends a sign-in that the app started. The cached status still says signed out. */
  const finishSignIn = () => act(() => signIn.options.onSignedIn?.(SIGNED_IN));

  it('makes Kiro the default when the sign-in ends', () => {
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(signIn.start).toHaveBeenCalledWith({ method: 'builder-id' });
    expect(stored().preferredProvider).toBe('bedrock');

    finishSignIn();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ preferredProvider: 'kiro' }));
    expect(stored().preferredProvider).toBe('kiro');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not change the default when only the status turns signed in', () => {
    const { onSave, rerender } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    // A sign-in in a terminal, then Check again
    kiro.status = SIGNED_IN;
    rerender();
    expect(onSave).not.toHaveBeenCalled();
    expect(stored().preferredProvider).toBe('bedrock');
  });

  it('keeps the provider that you picked after Kiro', () => {
    renderDialog({ preferredProvider: 'ollama' });
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('radio', { name: /Amazon Bedrock/ }));
    expect(stored().preferredProvider).toBe('bedrock');

    finishSignIn();
    expect(stored().preferredProvider).toBe('bedrock');
  });

  it('forgets the wish when the sign-in fails, also when you then check again', () => {
    const { onSave, rerender } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    act(() => signIn.options.onError?.('Sign-in timed out'));

    kiro.status = SIGNED_IN;
    rerender();
    finishSignIn();
    expect(onSave).not.toHaveBeenCalledWith(expect.objectContaining({ preferredProvider: 'kiro' }));
    expect(stored().preferredProvider).toBe('bedrock');
  });

  it('makes Kiro the default after the dialog closed, and keeps a theme change from the header', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ preferredProvider: 'bedrock' }));
    const onSave = vi.fn();
    const ui = (open: boolean) => (
      <PreferencesDialog open={open} onOpenChange={() => {}} onChange={onSave} />
    );
    const { rerender } = render(ui(true));
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    signIn.phase = 'waiting';
    rerender(ui(true));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    rerender(ui(false));

    // The header toggle saves on top of the stored preferences
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored(), visualMode: 'dark' }));
    signIn.phase = 'idle';
    finishSignIn();
    expect(stored()).toMatchObject({ preferredProvider: 'kiro', visualMode: 'dark' });
  });

  it('forgets the wish when the dialog closes with only the form open', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ preferredProvider: 'bedrock' }));
    const ui = (open: boolean) => (
      <PreferencesDialog open={open} onOpenChange={() => {}} onChange={() => {}} />
    );
    const { rerender } = render(ui(true));
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    rerender(ui(false));
    finishSignIn();
    expect(stored().preferredProvider).toBe('bedrock');
  });

  it('moves focus into each new view of the panel', () => {
    signIn.reset.mockImplementation(() => {
      signIn.phase = 'idle';
    });
    const { rerender } = renderDialog({});
    openForm();
    expect(screen.getByLabelText('Sign-in method')).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    signIn.phase = 'starting';
    rerender();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    signIn.phase = 'waiting';
    signIn.code = 'FVVW-JCBH';
    signIn.url = 'https://view.awsapps.com/start/#/device?user_code=FVVW-JCBH';
    rerender();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

    signIn.phase = 'error';
    signIn.message = 'Sign-in timed out';
    rerender();
    // The alert announces the message once: no live region around it
    expect(screen.getByRole('alert').closest('[aria-live]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByLabelText('Sign-in method')).toHaveFocus();
  });

  it('does not take the focus when the dialog opens while a sign-in waits', () => {
    signIn.phase = 'waiting';
    signIn.code = 'FVVW-JCBH';
    signIn.url = 'https://view.awsapps.com/start/#/device?user_code=FVVW-JCBH';
    renderDialog({});
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveFocus();
  });

  it('focuses Cancel in the sign-out confirmation', () => {
    kiro.status = SIGNED_IN;
    renderDialog({});
    fireEvent.click(screen.getByRole('button', { name: 'Sign out (Kiro)' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('keeps the default when you cancel the sign-in that the pick started', () => {
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('radio', { name: /Kiro/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    finishSignIn();
    expect(onSave).not.toHaveBeenCalled();
    expect(stored().preferredProvider).toBe('bedrock');
  });

  it('offers Sign out when signed in, and confirms it first', async () => {
    kiro.status = SIGNED_IN;
    signIn.signOut.mockResolvedValue(true);
    renderDialog({ preferredProvider: 'bedrock' });
    expect(screen.queryByRole('button', { name: 'Sign in (Kiro)' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out (Kiro)' }));
    const text = screen.getByText(/Sign out of Kiro\?/);
    expect(text).toHaveTextContent(
      'Sign out of Kiro? This also signs out Kiro CLI in your terminals and in other apps on this computer.'
    );
    expect(text).not.toHaveTextContent('Choose a different default provider');
    expect(signIn.signOut).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signIn.signOut).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText(/Sign out of Kiro\?/)).not.toBeInTheDocument());
  });

  it('keeps the confirmation open when sign-out fails', async () => {
    kiro.status = SIGNED_IN;
    signIn.signOut.mockResolvedValue(false);
    signIn.signOutError = 'Kiro CLI could not sign out';
    renderDialog({});
    fireEvent.click(screen.getByRole('button', { name: 'Sign out (Kiro)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(signIn.signOut).toHaveBeenCalled());
    expect(screen.getByText('Kiro CLI could not sign out')).toBeInTheDocument();
    expect(screen.getByText(/Sign out of Kiro\?/)).toBeInTheDocument();
  });

  it('tells you to pick another default provider when Kiro is the default', () => {
    kiro.status = SIGNED_IN;
    renderDialog({ preferredProvider: 'kiro' });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out (Kiro)' }));
    expect(screen.getByText(/Sign out of Kiro\?/)).toHaveTextContent(
      'Choose a different default provider after you sign out.'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Sign out of Kiro\?/)).not.toBeInTheDocument();
    expect(signIn.signOut).not.toHaveBeenCalled();
  });
});

describe('PreferencesDialog web search', () => {
  beforeEach(() => localStorage.clear());

  const openWebSearchTab = () => {
    // Radix Tabs switch on mousedown, not click
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Web Search' }), { button: 0 });
  };

  it('lists Brave Search, Exa, and Tavily, and disables providers with no key', () => {
    renderDialog({ tavilyApiKey: 'tvly-1' });
    openWebSearchTab();
    expect(screen.getByRole('radio', { name: /Brave Search/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Exa/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Tavily/ })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /Tavily/ })).toBeChecked();
  });

  it('saves a new key and the primary provider', () => {
    const { onSave } = renderDialog({ tavilyApiKey: 'tvly-1' });
    openWebSearchTab();

    fireEvent.click(screen.getByRole('button', { name: /Add key \(Exa\)/ }));
    fireEvent.change(screen.getByLabelText('Exa API key'), { target: { value: ' exa-1 ' } });
    const exa = screen.getByRole('radio', { name: /Exa/ });
    expect(exa).toBeEnabled();

    fireEvent.click(exa);
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ exaApiKey: 'exa-1', webSearchProvider: 'exa' })
    );
  });

  it('keeps the primary provider when a key for another provider is added', () => {
    const { onSave } = renderDialog({ tavilyApiKey: 'tvly-1' });
    openWebSearchTab();

    fireEvent.click(screen.getByRole('button', { name: /Add key \(Brave Search\)/ }));
    fireEvent.change(screen.getByLabelText('Brave Search API key'), { target: { value: 'b' } });
    expect(screen.getByRole('radio', { name: /Tavily/ })).toBeChecked();

    fireEvent.blur(screen.getByLabelText('Brave Search API key'));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ braveApiKey: 'b', webSearchProvider: 'tavily' })
    );
  });

  it('enables the fallback switch only with two or more keys', () => {
    const { onSave } = renderDialog({ braveApiKey: 'b' });
    openWebSearchTab();
    const fallback = screen.getByRole('switch', { name: /Use the next provider/ });
    expect(fallback).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Add key \(Tavily\)/ }));
    fireEvent.change(screen.getByLabelText('Tavily API key'), { target: { value: 'tvly-1' } });
    expect(fallback).toBeEnabled();
    expect(fallback).toBeChecked();

    fireEvent.click(fallback);
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ tavilyApiKey: 'tvly-1', webSearchFallback: false })
    );
  });

  it('shows Search the web by default off and disabled without a key', () => {
    renderDialog({});
    openWebSearchTab();
    const byDefault = screen.getByRole('switch', { name: /Search the web by default/ });
    expect(byDefault).toBeDisabled();
    expect(byDefault).not.toBeChecked();
    expect(screen.getByText('Add a key to use this.')).toBeInTheDocument();
  });

  it('turns on Search the web by default with a key, and saves when it changes', () => {
    const { onSave } = renderDialog({ braveApiKey: 'b' });
    openWebSearchTab();
    const byDefault = screen.getByRole('switch', { name: /Search the web by default/ });
    expect(byDefault).toBeEnabled();
    expect(byDefault).toBeChecked();
    expect(screen.getByText(/New chats start with web search on/)).toBeInTheDocument();

    fireEvent.click(byDefault);
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ webSearchByDefault: false }));
    expect(stored().webSearchByDefault).toBe(false);
    expect(byDefault).not.toBeChecked();
  });

  it('puts Search the web by default above the providers', () => {
    renderDialog({ braveApiKey: 'b' });
    openWebSearchTab();
    const byDefault = screen.getByRole('switch', { name: /Search the web by default/ });
    const providers = screen.getByRole('group', { name: 'Web search providers' });
    expect(
      byDefault.compareDocumentPosition(providers) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
});

describe('PreferencesDialog color theme', () => {
  beforeEach(() => localStorage.clear());

  const openDisplayTab = () => {
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
  };

  it('defaults to Neutral and saves the theme picked', () => {
    const { onSave } = renderDialog({});
    openDisplayTab();
    const picker = screen.getByRole('radiogroup', { name: 'Color theme' });
    expect(picker).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Neutral' })).toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: 'Rosé Pine' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ colorTheme: 'rose-pine' }));
  });

  it('names the variant for the current visual mode', () => {
    renderDialog({ colorTheme: 'cobaltz', visualMode: 'dark' });
    openDisplayTab();
    expect(screen.getByRole('radio', { name: 'Cobaltz' })).toBeChecked();
    // Dark mode shows the dark variant of every theme
    expect(screen.getAllByText('Dark', { selector: '.text-xs' })).toHaveLength(4);
    expect(screen.queryByText('Dawn')).not.toBeInTheDocument();
  });
});

describe('PreferencesDialog closing', () => {
  beforeEach(() => localStorage.clear());

  it('has a Done button instead of Save and Cancel, and says that changes save automatically', () => {
    renderDialog({ preferredProvider: 'bedrock' });
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Changes save automatically.');
  });

  it('closes on Escape after a change, with the change already saved', () => {
    const { onSave, onOpenChange } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.click(screen.getByRole('radio', { name: /Ollama/ }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ preferredProvider: 'ollama' }));
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
  });

  it('saves a value that is still being typed when the dialog closes', () => {
    const { onSave, onOpenChange } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    fireEvent.change(screen.getByLabelText('Avatar initials'), { target: { value: 'pc' } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ avatarInitials: 'PC' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('saves a typed value on Enter', () => {
    const { onSave } = renderDialog({ preferredProvider: 'bedrock' });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    const initials = screen.getByLabelText('Avatar initials');
    fireEvent.change(initials, { target: { value: 'ab' } });
    fireEvent.keyDown(initials, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ avatarInitials: 'AB' }));
  });
});

describe('PreferencesDialog display radio groups', () => {
  beforeEach(() => localStorage.clear());

  it('names the Appearance and Content density groups', () => {
    renderDialog({});
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Display/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Display/ }));
    expect(screen.getByRole('radiogroup', { name: 'Appearance' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Content density' })).toBeInTheDocument();
  });
});

describe('PreferencesDialog chat', () => {
  beforeEach(() => localStorage.clear());

  it('turns off the questions of the model, on by default, and keeps the time to answer', () => {
    const { onSave } = renderDialog({});
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Chat' }), { button: 0 });
    const setting = screen.getByRole('switch', { name: /Let the model ask questions/ });
    const time = screen.getByRole('radiogroup', { name: 'Time to answer a question' });
    expect(setting).toBeChecked();
    fireEvent.click(within(time).getByRole('radio', { name: '5 min' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ askUserTimeoutMinutes: 5 }));
    fireEvent.click(setting);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ askUserEnabled: false }));
    // The time stays, but it does nothing while the model cannot ask
    expect(within(time).getByRole('radio', { name: '5 min' })).toBeChecked();
    for (const radio of within(time).getAllByRole('radio')) expect(radio).toBeDisabled();
    fireEvent.click(setting);
    for (const radio of within(time).getAllByRole('radio')) expect(radio).toBeEnabled();
  });
  it('starts the instructions with the default, saves a change when focus leaves, and resets', () => {
    const { onSave } = renderDialog({});
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Chat' }), { button: 0 });
    const box = screen.getByRole('textbox', { name: 'Instructions' });
    const reset = screen.getByRole('button', { name: 'Reset to default' });
    expect(box).toHaveValue(DEFAULT_INSTRUCTIONS);
    expect(box).toHaveAttribute('maxLength', '4000');
    expect(reset).toBeDisabled();
    fireEvent.change(box, { target: { value: '' } });
    expect(onSave).not.toHaveBeenCalledWith(expect.objectContaining({ instructions: '' }));
    fireEvent.blur(box);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ instructions: '' }));
    fireEvent.click(reset);
    expect(box).toHaveValue(DEFAULT_INSTRUCTIONS);
  });
});

describe('PreferencesDialog appearance', () => {
  beforeEach(() => localStorage.clear());

  it('offers System, Light, and Dark, with System selected by default', () => {
    renderDialog({});
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    const group = screen.getByRole('radiogroup', { name: 'Appearance' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.getAttribute('value'))
    ).toEqual(['system', 'light', 'dark']);
    expect(within(group).getByRole('radio', { name: 'System' })).toBeChecked();
  });

  it('keeps a stored Dark choice', () => {
    renderDialog({ visualMode: 'dark' });
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Display' }), { button: 0 });
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  });
});

describe('PreferencesDialog MCP check', () => {
  beforeEach(() => {
    localStorage.clear();
    kiro.status = { state: 'not-installed' };
  });

  it('asks for an MCP check when it closes, after the pending save', () => {
    const events: string[] = [];
    const record = (name: string) => () => events.push(name);
    const onChanged = record('preferences');
    const onCheck = record('check');
    window.addEventListener(PREFERENCES_CHANGED_EVENT, onChanged);
    window.addEventListener(MCP_SERVERS_CHECK_EVENT, onCheck);

    try {
      const { onOpenChange } = renderDialog({ preferredProvider: 'bedrock' });
      fireEvent.click(screen.getByRole('button', { name: /Add key \(Groq\)/ }));
      fireEvent.change(screen.getByLabelText('Groq API key'), { target: { value: 'gsk_1' } });
      // Typed, not saved yet: the close saves it
      expect(events).toEqual([]);

      fireEvent.click(screen.getByRole('button', { name: 'Done' }));

      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(events).toEqual(['preferences', 'check']);
    } finally {
      window.removeEventListener(PREFERENCES_CHANGED_EVENT, onChanged);
      window.removeEventListener(MCP_SERVERS_CHECK_EVENT, onCheck);
    }
  });

  it('asks for no MCP check while it stays open', () => {
    const onCheck = vi.fn();
    window.addEventListener(MCP_SERVERS_CHECK_EVENT, onCheck);
    try {
      renderDialog({ preferredProvider: 'bedrock' });
      fireEvent.click(screen.getByRole('button', { name: /Add key \(Groq\)/ }));
      fireEvent.change(screen.getByLabelText('Groq API key'), { target: { value: 'gsk_1' } });
      fireEvent.blur(screen.getByLabelText('Groq API key'));
      expect(onCheck).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(MCP_SERVERS_CHECK_EVENT, onCheck);
    }
  });
});

describe('PreferencesDialog tabs at 390 px (#148)', () => {
  beforeEach(() => {
    localStorage.clear();
    kiro.status = { state: 'not-installed' };
  });

  it('uses two columns below sm and five from sm, with 44 px tabs on touch', () => {
    renderDialog({});
    const list = screen.getByRole('tablist');
    expect(list).toHaveClass('grid-cols-2', 'h-auto', 'sm:grid-cols-5', 'sm:pointer-fine:h-9');
    expect(list).not.toHaveClass('grid-cols-5');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Providers',
      'Chat',
      'Web Search',
      'MCP Servers',
      'Display',
    ]);
    tabs.forEach((tab) => expect(tab).toHaveClass('pointer-coarse:min-h-11'));
  });
});

describe('PreferencesDialog provider switches (SEC-25)', () => {
  beforeEach(() => {
    localStorage.clear();
    kiro.status = { state: 'not-installed' };
  });

  it('leaves a provider that is off out of the Default provider list and shows it as off', () => {
    providerChoice.enabled = ['ollama', 'anthropic'];
    renderDialog({ anthropicApiKey: 'sk-ant', groqApiKey: 'gsk' });
    const radios = within(screen.getByRole('radiogroup', { name: 'Default provider' }))
      .getAllByRole('radio')
      .map((radio) => radio.getAttribute('value'));
    expect(radios).toEqual(['ollama', 'anthropic']);
    const off = screen.getByRole('group', { name: 'Turned off' });
    expect(within(off).getByText('Groq')).toBeInTheDocument();
    expect(within(off).getByRole('switch', { name: 'Use Groq' })).not.toBeChecked();
    // The key stays in the preferences
    expect(stored().groqApiKey).toBe('gsk');
  });

  it('turns a provider off and saves the choice to the server', async () => {
    const { rerender } = renderDialog({});
    fireEvent.click(screen.getByRole('switch', { name: 'Use Amazon Bedrock' }));
    await waitFor(() => expect(providerChoice.save).toHaveBeenCalledTimes(1));
    expect(providerChoice.save.mock.calls[0][0]).not.toContain('bedrock');
    rerender();
    expect(screen.queryByRole('radio', { name: /Amazon Bedrock/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'));
  });

  it('turns a provider on again', async () => {
    providerChoice.enabled = ['ollama'];
    const { rerender } = renderDialog({});
    fireEvent.click(screen.getByRole('switch', { name: 'Use LM Studio' }));
    await waitFor(() => expect(providerChoice.save).toHaveBeenCalledWith(['ollama', 'lmstudio']));
    rerender();
    expect(screen.getByRole('radio', { name: /LM Studio/ })).toBeInTheDocument();
  });

  it('shows an optional Splash API key field when Splash is on', () => {
    providerChoice.enabled = ['ollama', 'splash'];
    renderDialog({});
    expect(screen.getByLabelText('Splash API key (optional)')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Splash/ })).toBeEnabled();
  });

  it('does not let you turn off the last provider', () => {
    providerChoice.enabled = ['ollama'];
    renderDialog({});
    expect(screen.getByRole('switch', { name: 'Use Ollama' })).toBeDisabled();
  });

  it('shows the default from the first provider that is on when the stored one is off', () => {
    providerChoice.enabled = ['lmstudio', 'groq'];
    renderDialog({ preferredProvider: 'anthropic', anthropicApiKey: 'sk-ant' });
    expect(screen.getByRole('radio', { name: /LM Studio/ })).toBeChecked();
    // The stored default is kept, so it comes back when Anthropic is on again
    expect(stored().preferredProvider).toBe('anthropic');
  });

  it('says Not saved when the server refuses the choice', async () => {
    providerChoice.save.mockRejectedValueOnce(new Error('Could not read or save the providers'));
    renderDialog({});
    fireEvent.click(screen.getByRole('switch', { name: 'Use Groq' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Could not read or save the providers'
    );
  });

  it('keeps a Kiro switch when Kiro is on but kiro-cli is missing', () => {
    renderDialog({});
    expect(screen.getByRole('switch', { name: 'Use Kiro' })).toBeChecked();
    expect(screen.getByText('Kiro CLI not found')).toBeInTheDocument();
  });
});
