/**
 * ProviderSetup
 *
 * The first-run screen: choose the providers to use before the chat opens. The choice goes to
 * `~/.local-llm-ui/providers.json` on the server, so the screen shows only once for this computer.
 * Preferences → Providers changes it later.
 */
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

import { providerOptions } from '../components/sidebar/providerOptions';
import { useSaveProviderSelection } from '../hooks/useProviderSelection';
import { PROVIDER_API_KEY_FIELDS } from '../utils/preferences';
import type { Provider } from '../utils/preferences';
import { ALL_PROVIDERS, FIRST_RUN_PROVIDERS, normalizeProviders } from '../utils/providerSelection';

/** What a provider needs, in a few words */
const providerNeed = (provider: Provider, detail?: string): string => {
  if (provider === 'kiro') return 'Needs Kiro CLI';
  if (PROVIDER_API_KEY_FIELDS[provider]) return 'Needs an API key';
  return detail ?? '';
};

export function ProviderSetup() {
  const save = useSaveProviderSelection();
  const [selected, setSelected] = useState<Provider[]>([...FIRST_RUN_PROVIDERS]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggle = (provider: Provider, on: boolean) =>
    setSelected((current) =>
      normalizeProviders(on ? [...current, provider] : current.filter((p) => p !== provider))
    );

  const handleContinue = async () => {
    setSaving(true);
    setError('');
    try {
      // The cache gets the stored choice, and AppShell opens the chat
      await save(selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the providers.');
      setSaving(false);
    }
  };

  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4">
      <section aria-labelledby="provider-setup-title" className="w-full max-w-md space-y-4">
        <div className="space-y-1">
          <h1 id="provider-setup-title" className="text-xl font-semibold text-foreground">
            Choose your providers
          </h1>
          <p className="text-sm text-muted-foreground">
            The app shows models only from the providers that you turn on. You can change this later
            in Preferences → Providers.
          </p>
        </div>

        <ul className="divide-y rounded-lg border bg-card">
          {providerOptions(ALL_PROVIDERS).map((option) => {
            const id = `setup-provider-${option.value}`;
            const need = providerNeed(option.value, option.detail);
            return (
              <li key={option.value} className="flex min-h-11 items-center gap-3 px-3 py-2">
                <img
                  src={option.icon}
                  alt=""
                  className={cn('h-4 w-4', option.mono && 'dark:invert')}
                />
                <Label htmlFor={id} className="flex flex-1 flex-col items-start gap-0 font-normal">
                  {option.label}
                  {need && <span className="text-xs text-muted-foreground">{need}</span>}
                </Label>
                <Switch
                  id={id}
                  checked={selected.includes(option.value)}
                  onCheckedChange={(on) => toggle(option.value, on)}
                />
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-3">
          <p role="status" className="text-sm text-muted-foreground">
            {selected.length === 0
              ? 'Turn on at least one provider.'
              : `${selected.length} of ${ALL_PROVIDERS.length} on`}
          </p>
          <Button
            type="button"
            disabled={selected.length === 0 || saving}
            onClick={() => void handleContinue()}
          >
            {saving ? 'Saving…' : 'Continue'}
          </Button>
        </div>
      </section>
    </main>
  );
}
