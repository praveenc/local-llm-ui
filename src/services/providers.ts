/**
 * The provider choice on the server (`GET` and `POST /api/providers`, SEC-25)
 */
import type { Provider } from '../db/types';
import { parseProviderSelectionResponse } from '../utils/providerSelection';
import type { ProviderSelection, ProviderSelectionRequest } from '../utils/providerSelection';

const UNREADABLE = 'The server sent a provider list that the app cannot read.';

async function errorText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === 'string' && body.error) return body.error;
  } catch {
    // The body is not JSON
  }
  return `HTTP error! status: ${response.status}`;
}

async function readSelection(response: Response): Promise<ProviderSelection> {
  if (!response.ok) throw new Error(await errorText(response));
  const selection = parseProviderSelectionResponse(await response.json().catch(() => undefined));
  if (!selection) throw new Error(UNREADABLE);
  return selection;
}

/** The stored choice. Throws when the server does not answer with one. */
export async function getProviderSelection(): Promise<ProviderSelection> {
  return readSelection(await fetch('/api/providers'));
}

/** Stores the providers that are on; throws the server's message in words when it refuses */
export async function saveProviderSelection(enabled: Provider[]): Promise<ProviderSelection> {
  const body: ProviderSelectionRequest = { enabled };
  return readSelection(
    await fetch('/api/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}
