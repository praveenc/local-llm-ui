import { isRecord } from './isRecord.ts';

export interface SplashModel {
  id: string;
  vision: boolean;
  maxContextTokens?: number;
  reasoningEfforts: string[];
}

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined;

/** The efforts that Splash documents; any other value is dropped, so the list stays small */
const SPLASH_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/** The chat route refuses a longer model id (MODEL_ID_MAX in server/security.ts) */
const MODEL_ID_MAX = 256;

const positiveNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

/**
 * The model that Splash serves, from its `/v1/models` JSON, or null when the JSON is not from
 * Splash (SEC-22). The shape is not documented, so the reader accepts several field names. A
 * plain OpenAI list has none of the Splash fields, so a different server gives null.
 */
export function parseSplashModels(json: unknown): { models: SplashModel[] } | null {
  if (!isRecord(json) || !Array.isArray(json.data)) return null;
  const entry: unknown = json.data[0];
  if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id) return null;
  // eslint-disable-next-line no-control-regex -- the id goes to the page and back as the model
  if (entry.id.length > MODEL_ID_MAX || /[\u0000-\u001f\u007f]/.test(entry.id)) return null;
  const isSplash = ['capabilities', 'input_modalities', 'reasoning', 'max_model_len'].some(
    (key) => key in entry
  );
  if (!isSplash) return null;

  const caps = isRecord(entry.capabilities) ? entry.capabilities : {};
  const reasoning = isRecord(entry.reasoning) ? entry.reasoning : {};
  const modalities = strings(entry.input_modalities) ?? strings(caps.input_modalities) ?? [];
  const efforts =
    strings(reasoning.efforts) ??
    strings(entry.reasoning_efforts) ??
    strings(caps.reasoning_efforts) ??
    [];
  const maxContextTokens =
    positiveNumber(caps.max_context_tokens) ??
    positiveNumber(entry.max_model_len) ??
    positiveNumber(entry.context_length);

  return {
    models: [
      {
        id: entry.id,
        vision: entry.vision === true || modalities.includes('image'),
        ...(maxContextTokens === undefined ? {} : { maxContextTokens }),
        reasoningEfforts: SPLASH_EFFORTS.filter((effort) => efforts.includes(effort)),
      },
    ],
  };
}
