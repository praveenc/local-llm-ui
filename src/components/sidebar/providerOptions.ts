/**
 * Provider metadata for the Preferences dialog
 */
import { PROVIDER_NAMES } from '../../utils/attachments';
import type { Provider } from '../../utils/preferences';

export interface ProviderOption {
  value: Provider;
  label: string;
  icon: string;
  /** Connection detail, for providers that need no API key */
  detail?: string;
  /** Where to get an API key, for providers that need one */
  keyUrl?: string;
  /** Black icon that must be inverted in dark mode */
  mono?: boolean;
}

export const NO_KEY_PROVIDERS: ProviderOption[] = [
  {
    value: 'bedrock',
    label: PROVIDER_NAMES.bedrock,
    icon: '/bedrock_bw.svg',
    mono: true,
    detail: 'AWS credentials',
  },
  {
    value: 'lmstudio',
    label: PROVIDER_NAMES.lmstudio,
    icon: '/lmstudio_icon.svg',
    mono: true,
    detail: 'localhost:1234',
  },
  {
    value: 'ollama',
    label: PROVIDER_NAMES.ollama,
    icon: '/ollama_icon.svg',
    mono: true,
    detail: 'localhost:11434',
  },
  {
    value: 'splash',
    label: PROVIDER_NAMES.splash,
    icon: '/splash_icon.svg',
    mono: true,
    detail: 'localhost:8000',
  },
];

/** Shown in Preferences only when kiro-cli is installed, so it is not in NO_KEY_PROVIDERS */
export const KIRO_PROVIDER: ProviderOption = {
  value: 'kiro',
  label: PROVIDER_NAMES.kiro,
  icon: '/kiro-color.svg',
};

export const API_KEY_PROVIDERS: ProviderOption[] = [
  {
    value: 'anthropic',
    label: PROVIDER_NAMES.anthropic,
    icon: '/claude-color.svg',
    keyUrl: 'https://console.anthropic.com',
  },
  { value: 'bedrock-mantle', label: PROVIDER_NAMES['bedrock-mantle'], icon: '/bedrock-color.svg' },
  {
    value: 'cerebras',
    label: PROVIDER_NAMES.cerebras,
    icon: '/cerebras_icon.svg',
    keyUrl: 'https://cloud.cerebras.ai',
  },
  {
    value: 'groq',
    label: PROVIDER_NAMES.groq,
    icon: '/groq_icon.svg',
    mono: true,
    keyUrl: 'https://console.groq.com/keys',
  },
  {
    value: 'openrouter',
    label: PROVIDER_NAMES.openrouter,
    icon: '/openrouter_icon.svg',
    mono: true,
    keyUrl: 'https://openrouter.ai/settings/keys',
  },
];

export const MANTLE_REGIONS = [
  { label: 'US East (N. Virginia)', value: 'us-east-1' },
  { label: 'US East (Ohio)', value: 'us-east-2' },
  { label: 'US West (Oregon)', value: 'us-west-2' },
  { label: 'Asia Pacific (Tokyo)', value: 'ap-northeast-1' },
  { label: 'Asia Pacific (Mumbai)', value: 'ap-south-1' },
  { label: 'Asia Pacific (Jakarta)', value: 'ap-southeast-3' },
  { label: 'Europe (Frankfurt)', value: 'eu-central-1' },
  { label: 'Europe (Ireland)', value: 'eu-west-1' },
  { label: 'Europe (London)', value: 'eu-west-2' },
  { label: 'Europe (Milan)', value: 'eu-south-1' },
  { label: 'Europe (Stockholm)', value: 'eu-north-1' },
  { label: 'South America (São Paulo)', value: 'sa-east-1' },
];

const ALL_OPTIONS: readonly ProviderOption[] = [
  ...NO_KEY_PROVIDERS,
  KIRO_PROVIDER,
  ...API_KEY_PROVIDERS,
];

/** The options of these providers, in the order given */
export const providerOptions = (providers: readonly Provider[]): ProviderOption[] =>
  providers.flatMap((provider) => ALL_OPTIONS.find((p) => p.value === provider) ?? []);

export const providerLabel = (provider: Provider): string => PROVIDER_NAMES[provider];
