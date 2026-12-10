/**
 * ProviderSettings
 *
 * Default provider choice and API keys in one list. A provider that needs an API key
 * can become the default only after its key is set. Each provider has an on/off switch (SEC-25):
 * a provider that is off leaves the Default provider list and shows in "Turned off". Its key
 * stays in the preferences.
 */
import { Check } from 'lucide-react';

import { Fragment, type ReactNode, useState } from 'react';

import { SecretInput } from '@/components/shared/SecretInput';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

import type { KiroSignIn } from '../../hooks/useKiroSignIn';
import { kiroAccountLabel } from '../../utils/kiroStatus';
import type { KiroStatus } from '../../utils/kiroStatus';
import {
  DEFAULT_MANTLE_REGION,
  PROVIDER_API_KEY_FIELDS,
  isProviderConfigured,
} from '../../utils/preferences';
import type { KiroSignInPreference } from '../../utils/preferences';
import type { ApiKeyField, Provider, UserPreferences } from '../../utils/preferences';
import { ALL_PROVIDERS, effectivePreferredProvider } from '../../utils/providerSelection';
import {
  THINKING_EFFORT_PROVIDERS,
  defaultThinkingEffortOptions,
  getDefaultThinkingEffort,
  isThinkingEffort,
} from '../../utils/thinkingEffort';
import type { ThinkingEffort } from '../../utils/thinkingEffort';
import { KiroUsageLine } from '../chat/KiroUsageLine';
import { KiroChatDefaults } from './KiroChatDefaults';
import { KiroSessionsChoice } from './KiroSessionsChoice';
import { KIRO_PANEL_ID, KiroSignInPanel } from './KiroSignInPanel';
import type { KiroPanelMode } from './KiroSignInPanel';
import {
  API_KEY_PROVIDERS,
  KIRO_PROVIDER,
  MANTLE_REGIONS,
  NO_KEY_PROVIDERS,
  providerOptions,
} from './providerOptions';
import type { ProviderOption } from './providerOptions';

interface ProviderSettingsProps {
  preferences: UserPreferences;
  onUpdate: <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => void;
  /** State of kiro-cli. The Kiro row shows only when it is known and kiro-cli is installed. */
  kiro?: {
    status: KiroStatus | undefined;
    refresh: () => void | Promise<void>;
    isRefreshing: boolean;
    signIn: KiroSignIn;
    /** Say whether Kiro becomes the default provider when the sign-in ends */
    setMakeDefault: (value: boolean) => void;
    /** The folder for new Kiro chats saved: the footer says "Saved" too */
    onFolderSaved?: () => void;
  };
  /** The providers that are on. Unset: all of them. */
  enabledProviders?: readonly Provider[];
  /** Turns a provider on or off; unset hides the switches */
  onToggleProvider?: (provider: Provider, on: boolean) => void;
  /** A change of the provider choice is on its way to the server */
  isSavingProviders?: boolean;
}

export function ProviderSettings({
  preferences,
  onUpdate,
  kiro,
  enabledProviders = ALL_PROVIDERS,
  onToggleProvider,
  isSavingProviders,
}: ProviderSettingsProps) {
  const [editing, setEditing] = useState<Provider | null>(null);
  const [kiroPanel, setKiroPanel] = useState<KiroPanelMode>('closed');
  const isOn = (provider: Provider) => enabledProviders.includes(provider);
  // The stored default stays when its provider is off; the list shows the one that is used
  const defaultProvider = effectivePreferredProvider(
    preferences.preferredProvider,
    enabledProviders
  );
  const localOn = NO_KEY_PROVIDERS.filter((option) => isOn(option.value));
  const keyedOn = API_KEY_PROVIDERS.filter((option) => isOn(option.value));
  const off = providerOptions(ALL_PROVIDERS.filter((provider) => !isOn(provider)));
  // Kiro shows its full row only when kiro-cli is there; else a row with the switch only
  const kiroOn = isOn('kiro');
  const kiroRowShown = kiroOn && !!kiro?.status && kiro.status.state !== 'not-installed';

  /** The on/off switch of a provider; the last provider that is on cannot be turned off */
  const toggle = (option: ProviderOption) =>
    onToggleProvider && (
      <ProviderSwitch
        option={option}
        on={isOn(option.value)}
        disabled={isSavingProviders || (isOn(option.value) && enabledProviders.length === 1)}
        onChange={(on) => onToggleProvider(option.value, on)}
      />
    );

  const handleProviderChange = (value: string) => {
    // Kiro cannot be the default until you sign in: open the sign-in and keep the choice
    if (value === 'kiro' && kiro?.status?.state === 'signed-out') {
      kiro.setMakeDefault(true);
      if (kiro.signIn.phase === 'idle') setKiroPanel('form');
      return;
    }
    // The last pick wins: a sign-in that ends later does not make Kiro the default
    kiro?.setMakeDefault(false);
    onUpdate('preferredProvider', value as Provider);
  };

  // Default thinking effort, shown on the selected provider's row
  const thinkingRow = (option: ProviderOption) =>
    option.value === defaultProvider && (
      <DefaultThinkingRow
        option={option}
        value={getDefaultThinkingEffort(preferences.thinkingEffortByProvider, option.value)}
        onChange={(effort) =>
          onUpdate('thinkingEffortByProvider', {
            ...preferences.thinkingEffortByProvider,
            [option.value]: effort,
          })
        }
      />
    );

  // The Kiro row, or only its switch when kiro-cli is not there
  const kiroRows = (
    <>
      {kiroOn && kiro && !kiroRowShown && onToggleProvider && (
        <SwitchOnlyRow
          option={KIRO_PROVIDER}
          status={kiro.status ? 'Kiro CLI not found' : 'Checking…'}
          toggle={toggle(KIRO_PROVIDER)}
        />
      )}
      {kiroRowShown && kiro && (
        <KiroRow
          {...kiro}
          panel={kiroPanel}
          onPanelChange={setKiroPanel}
          saved={preferences.kiroSignIn}
          isDefault={defaultProvider === 'kiro'}
          toggle={toggle(KIRO_PROVIDER)}
          onRemember={(pref) => onUpdate('kiroSignIn', pref)}
          thinking={
            <>
              {thinkingRow(KIRO_PROVIDER)}
              <KiroSessionsChoice
                signedIn={kiro.status?.state === 'signed-in'}
                value={preferences.showKiroSessions}
                onChange={(show) => onUpdate('showKiroSessions', show)}
              />
              <KiroChatDefaults
                signedIn={kiro.status?.state === 'signed-in'}
                defaultAgent={preferences.kiroDefaultAgent}
                onDefaultAgentChange={(id) => onUpdate('kiroDefaultAgent', id)}
                onFolderSaved={kiro.onFolderSaved}
              />
            </>
          }
        />
      )}
    </>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Default provider</h3>
        <p className="text-xs text-muted-foreground">
          New conversations start with the model you last picked in the chat. If that model is not
          available, they use the last model from this provider. Add an API key to make a provider
          available.
        </p>
      </div>

      <RadioGroup
        aria-label="Default provider"
        value={defaultProvider}
        onValueChange={handleProviderChange}
        className="gap-4"
      >
        {(localOn.length > 0 || kiroOn) && (
          <ProviderGroup title="AWS and local">
            {/* Alphabetical: Kiro comes after Amazon Bedrock */}
            {!isOn('bedrock') && kiroRows}
            {localOn.map((option) => (
              <Fragment key={option.value}>
                <ProviderRow
                  option={option}
                  status={<span className="text-xs text-muted-foreground">{option.detail}</span>}
                  toggle={toggle(option)}
                >
                  {option.value === 'splash' && (
                    <div className="space-y-1.5 border-t bg-muted/40 py-3 pl-10 pr-3">
                      <Label htmlFor="provider-splash-key">Splash API key (optional)</Label>
                      <SecretInput
                        id="provider-splash-key"
                        value={preferences.splashApiKey || ''}
                        onChange={(e) => onUpdate('splashApiKey', e.target.value.trim())}
                        placeholder="Only for splash serve --api-key"
                      />
                      <p className="text-xs text-muted-foreground">
                        Leave this empty unless you start Splash with{' '}
                        <code className="font-mono">--api-key</code>.
                      </p>
                    </div>
                  )}
                  {thinkingRow(option)}
                </ProviderRow>
                {option.value === 'bedrock' && kiroRows}
              </Fragment>
            ))}
          </ProviderGroup>
        )}

        {keyedOn.length > 0 && (
          <ProviderGroup title="API key providers">
            {keyedOn.map((option) => {
              const field = PROVIDER_API_KEY_FIELDS[option.value] as ApiKeyField;
              const hasKey = isProviderConfigured(preferences, option.value);
              const isEditing = editing === option.value;
              const panelId = `provider-${option.value}-key-panel`;

              return (
                <ProviderRow
                  key={option.value}
                  option={option}
                  disabled={!hasKey}
                  status={
                    hasKey ? (
                      <span className="flex items-center gap-1 text-xs text-status-ok">
                        <Check className="h-3 w-3" aria-hidden />
                        Key set
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">No key</span>
                    )
                  }
                  action={
                    <Button
                      type="button"
                      variant={hasKey || isEditing ? 'ghost' : 'outline'}
                      size="sm"
                      className="h-7 w-16"
                      aria-expanded={isEditing}
                      aria-controls={panelId}
                      aria-label={`${isEditing ? 'Done' : hasKey ? 'Edit key' : 'Add key'} (${option.label})`}
                      onClick={() => setEditing(isEditing ? null : option.value)}
                    >
                      {isEditing ? 'Done' : hasKey ? 'Edit' : 'Add key'}
                    </Button>
                  }
                  toggle={toggle(option)}
                >
                  {isEditing && (
                    <div id={panelId} className="space-y-3 border-t bg-muted/40 py-3 pl-10 pr-3">
                      <div className="space-y-1.5">
                        <Label htmlFor={`provider-${option.value}-key`}>
                          {option.label} API key
                        </Label>
                        <SecretInput
                          id={`provider-${option.value}-key`}
                          autoFocus
                          value={preferences[field] || ''}
                          onChange={(e) => onUpdate(field, e.target.value.trim())}
                          placeholder="Paste your API key"
                        />
                        {option.keyUrl && (
                          <p className="text-xs text-muted-foreground">
                            Get a key at{' '}
                            <a
                              href={option.keyUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary hover:underline"
                            >
                              {new URL(option.keyUrl).host}
                            </a>
                          </p>
                        )}
                      </div>

                      {option.value === 'bedrock-mantle' && (
                        <div className="space-y-1.5">
                          <Label htmlFor="provider-mantle-region">Region</Label>
                          <Select
                            value={preferences.bedrockMantleRegion || DEFAULT_MANTLE_REGION}
                            onValueChange={(v) => onUpdate('bedrockMantleRegion', v)}
                          >
                            <SelectTrigger id="provider-mantle-region">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {MANTLE_REGIONS.map((region) => (
                                <SelectItem key={region.value} value={region.value}>
                                  {region.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                  )}
                  {thinkingRow(option)}
                  {option.value === 'openrouter' && hasKey && (
                    <OpenRouterFreeOnlyRow
                      value={preferences.openrouterFreeOnly === true}
                      onChange={(on) => onUpdate('openrouterFreeOnly', on)}
                    />
                  )}
                </ProviderRow>
              );
            })}
          </ProviderGroup>
        )}
      </RadioGroup>

      {onToggleProvider && off.length > 0 && (
        <ProviderGroup title="Turned off">
          {off.map((option) => (
            <SwitchOnlyRow
              key={option.value}
              option={option}
              status="Off"
              muted
              toggle={toggle(option)}
            />
          ))}
        </ProviderGroup>
      )}
    </div>
  );
}

function ProviderSwitch({
  option,
  on,
  disabled,
  onChange,
}: {
  option: ProviderOption;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Switch
      checked={on}
      disabled={disabled}
      aria-label={`Use ${option.label}`}
      onCheckedChange={onChange}
    />
  );
}

/** A provider row with no radio: a provider that is off, or Kiro with no kiro-cli */
function SwitchOnlyRow({
  option,
  status,
  muted,
  toggle,
}: {
  option: ProviderOption;
  status: string;
  muted?: boolean;
  toggle: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-3 px-3 py-2">
      <img
        src={option.icon}
        alt=""
        className={cn('h-4 w-4', option.mono && 'dark:invert', muted && 'opacity-50')}
      />
      <span className={cn('flex-1 text-sm', muted && 'text-muted-foreground')}>{option.label}</span>
      <span className="text-xs text-muted-foreground">{status}</span>
      {toggle}
    </div>
  );
}

function ProviderGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="space-y-2">
      <p className="text-[13px] text-muted-foreground">{title}</p>
      <div className="divide-y rounded-lg border">{children}</div>
    </div>
  );
}

type KiroRowProps = NonNullable<ProviderSettingsProps['kiro']> & {
  panel: KiroPanelMode;
  onPanelChange: (mode: KiroPanelMode) => void;
  saved?: KiroSignInPreference;
  isDefault: boolean;
  onRemember: (preference: KiroSignInPreference) => void;
  /** The Default thinking row, when Kiro is the default provider, and the sessions choice */
  thinking?: ReactNode;
  /** The on/off switch */
  toggle?: ReactNode;
};

/** The Kiro row: shows whether kiro-cli is installed, up to date, and signed in */
function KiroRow({
  status,
  refresh,
  isRefreshing,
  signIn,
  setMakeDefault,
  panel,
  onPanelChange,
  saved,
  isDefault,
  onRemember,
  thinking,
  toggle,
}: KiroRowProps) {
  if (!status || status.state === 'not-installed') return null;
  const signedIn = status.state === 'signed-in';
  const signedOut = status.state === 'signed-out';

  let action: ReactNode = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7"
      disabled={isRefreshing}
      aria-label="Check again (Kiro)"
      onClick={() => void refresh()}
    >
      {isRefreshing ? 'Checking…' : 'Check again'}
    </Button>
  );
  if (signedIn) {
    action = (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7"
        aria-expanded={panel === 'sign-out'}
        aria-controls={KIRO_PANEL_ID}
        aria-label="Sign out (Kiro)"
        onClick={() => onPanelChange(panel === 'sign-out' ? 'closed' : 'sign-out')}
      >
        Sign out
      </Button>
    );
  } else if (signedOut) {
    action = (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7"
        disabled={signIn.phase !== 'idle'}
        aria-expanded={panel === 'form' || signIn.phase !== 'idle'}
        aria-controls={KIRO_PANEL_ID}
        aria-label="Sign in (Kiro)"
        onClick={() => onPanelChange('form')}
      >
        Sign in
      </Button>
    );
  }

  return (
    <ProviderRow
      option={KIRO_PROVIDER}
      // Signed out: you can pick Kiro, and the app asks you to sign in
      disabled={!signedIn && !signedOut}
      status={
        <span
          aria-live="polite"
          className={cn(
            'flex items-center gap-1 text-xs',
            signedIn ? 'text-status-ok' : 'text-muted-foreground'
          )}
        >
          {signedIn && <Check className="h-3 w-3" aria-hidden />}
          {KIRO_STATUS_TEXT[status.state]}
        </span>
      }
      action={action}
      toggle={toggle}
    >
      <div className="break-words border-t bg-muted/40 py-2 pl-10 pr-3 text-xs text-muted-foreground">
        <KiroDetail status={status} refresh={refresh} isRefreshing={isRefreshing} />
        {signedIn && <KiroUsageLine className="mt-1" />}
      </div>
      <KiroSignInPanel
        signedIn={signedIn}
        signIn={signIn}
        mode={panel}
        onModeChange={onPanelChange}
        saved={saved}
        isDefault={isDefault}
        onRemember={onRemember}
        onDismiss={() => setMakeDefault(false)}
      />
      {thinking}
    </ProviderRow>
  );
}

const KIRO_STATUS_TEXT: Record<Exclude<KiroStatus['state'], 'not-installed'>, string> = {
  'signed-in': 'Signed in',
  'signed-out': 'Not signed in',
  unsupported: 'Update needed',
  error: 'Cannot run',
};

function KiroDetail({
  status,
  refresh,
  isRefreshing,
}: {
  status: KiroStatus;
  refresh: KiroRowProps['refresh'];
  isRefreshing: boolean;
}) {
  switch (status.state) {
    case 'signed-in':
      return (
        <>
          {[
            status.account.email,
            kiroAccountLabel(status.account.type),
            `Kiro CLI ${status.version}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </>
      );
    case 'signed-out':
      return (
        <>
          Sign in with AWS Builder ID or IAM Identity Center. You can also run{' '}
          <code className="font-mono">kiro-cli login</code> in a terminal, then click{' '}
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-xs"
            disabled={isRefreshing}
            aria-label="Check again (Kiro)"
            onClick={() => void refresh()}
          >
            {isRefreshing ? 'Checking…' : 'Check again'}
          </Button>
          .
        </>
      );
    case 'unsupported':
      return (
        <>
          Kiro CLI {status.version} is not supported. Update to Kiro CLI 3 with{' '}
          <code className="font-mono">kiro-cli update</code>.
        </>
      );
    case 'error':
      return (
        <>
          Could not run <code className="font-mono">{status.path}</code>: {status.message}
        </>
      );
    default:
      return null;
  }
}

interface ProviderRowProps {
  option: ProviderOption;
  disabled?: boolean;
  status: ReactNode;
  action?: ReactNode;
  /** The on/off switch, at the end of the row */
  toggle?: ReactNode;
  children?: ReactNode;
}

function ProviderRow({ option, disabled, status, action, toggle, children }: ProviderRowProps) {
  const id = `provider-${option.value}`;
  return (
    <div>
      <div className="flex min-h-11 items-center gap-3 px-3 py-2">
        <RadioGroupItem value={option.value} id={id} disabled={disabled} />
        <Label
          htmlFor={id}
          className={cn(
            'flex flex-1 items-center gap-2 font-normal',
            disabled ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer'
          )}
        >
          <img
            src={option.icon}
            alt=""
            className={cn('h-4 w-4', option.mono && 'dark:invert', disabled && 'opacity-50')}
          />
          {option.label}
        </Label>
        {status}
        {action}
        {toggle}
      </div>
      {children}
    </div>
  );
}

/**
 * OpenRouter: list only the free models (an id that ends in `:free`, and the `openrouter/free`
 * router). The switch filters the loaded list, so it applies at once.
 */
function OpenRouterFreeOnlyRow({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = 'provider-openrouter-free-only';
  return (
    <div className="flex items-center gap-3 border-t bg-muted/40 py-2 pl-10 pr-3">
      <Label htmlFor={id} className="flex-1 text-xs font-normal">
        Free models only
        <span className="block text-muted-foreground">
          The model picker shows only the models that OpenRouter offers at no cost.
        </span>
      </Label>
      <Switch id={id} checked={value} onCheckedChange={onChange} />
    </div>
  );
}

interface DefaultThinkingRowProps {
  option: ProviderOption;
  value: ThinkingEffort;
  onChange: (value: ThinkingEffort) => void;
}

/**
 * Default thinking effort for one provider. The chat input starts with this value when you pick
 * one of the provider's models. Not shown for providers that do not send a thinking effort.
 */
function DefaultThinkingRow({ option, value, onChange }: DefaultThinkingRowProps) {
  if (!THINKING_EFFORT_PROVIDERS.includes(option.value)) return null;
  const id = `provider-${option.value}-thinking`;
  return (
    <div className="flex items-center gap-3 border-t bg-muted/40 py-2 pl-10 pr-3">
      <Label htmlFor={id} className="flex-1 text-xs font-normal">
        Default thinking
        <span className="block text-muted-foreground">
          Used by models that accept a thinking effort.
        </span>
      </Label>
      <Select
        value={value}
        onValueChange={(next) => {
          if (isThinkingEffort(next)) onChange(next);
        }}
      >
        <SelectTrigger
          id={id}
          size="sm"
          className="w-32"
          aria-label={`Default thinking (${option.label})`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {defaultThinkingEffortOptions(option.value).map((effort) => (
            <SelectItem key={effort.value} value={effort.value}>
              {effort.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
