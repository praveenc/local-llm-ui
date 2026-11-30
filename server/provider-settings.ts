/**
 * The providers that the user turned on (SEC-25), stored in `~/.local-llm-ui/providers.json`
 * (mode 0600, the folder 0700) as `{ "version": 1, "enabled": [...] }`. The file has provider ids
 * only, never an API key: the keys stay in the browser preferences.
 *
 * No file, or a file that is not valid, means "not set up" (`configured: false`, every provider
 * on). Writes go to a temp file in the same folder, then a rename, one at a time. The last read
 * is kept in memory; a write replaces it. A read error that can pass (for example EIO) is not
 * kept, so the next read tries again. Edit the file by hand only while the dev server is off.
 *
 * Logs name the reason class only: no path and no file content.
 */
import { lstat, readFile, rename, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';

import type { Provider } from '../src/db/types.ts';
import {
  ALL_PROVIDERS,
  PROVIDERS_FILE_VERSION,
  PROVIDER_SELECTION_BODY_LIMIT,
  parseProvidersFile,
} from '../src/utils/providerSelection.ts';
import type { ProviderSelection } from '../src/utils/providerSelection.ts';
import { ensurePrivateDir } from './kiro/settings.ts';

const SETTINGS_FOLDER = '.local-llm-ui';
const SETTINGS_FILE = 'providers.json';

export interface ProviderSettings {
  read(): Promise<ProviderSelection>;
  /** Stores a list that `parseProviderSelectionRequest` accepted */
  write(enabled: Provider[]): Promise<ProviderSelection>;
}

export interface ProviderSettingsOptions {
  home: string;
  /** The user id that must own the file and the folder. Tests set it; default `process.getuid()`. */
  uid?: number;
}

const NOT_SET_UP: ProviderSelection = { configured: false, enabled: [...ALL_PROVIDERS] };

/** Read errors that stay until someone fixes the file */
const PERSISTENT_ERROR_CODES = new Set(['EACCES', 'EPERM']);

const errorCode = (error: unknown) =>
  error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;

export function createProviderSettings(options: ProviderSettingsOptions): ProviderSettings {
  const uid = () => options.uid ?? process.getuid?.();
  const settingsDir = path.join(options.home, SETTINGS_FOLDER);
  const settingsFile = path.join(settingsDir, SETTINGS_FILE);

  let cached: Promise<ProviderSelection> | undefined;
  let writing: Promise<unknown> = Promise.resolve();

  async function readFromDisk(onTransientError: () => void): Promise<ProviderSelection> {
    try {
      const info = await lstat(settingsFile);
      const owner = uid();
      if (
        !info.isFile() ||
        info.size > PROVIDER_SELECTION_BODY_LIMIT ||
        (owner !== undefined && info.uid !== owner)
      ) {
        console.warn('[providers] the providers file is not usable, treating it as not set up');
        return NOT_SET_UP;
      }
      const enabled = parseProvidersFile(JSON.parse(await readFile(settingsFile, 'utf8')));
      if (!enabled) {
        console.warn('[providers] the providers file is not valid, treating it as not set up');
        return NOT_SET_UP;
      }
      return { configured: true, enabled };
    } catch (error) {
      const code = errorCode(error);
      if (code !== 'ENOENT') {
        console.warn('[providers] could not read the providers file, treating it as not set up');
        // A read error can pass (EIO, EMFILE). Do not keep it: the next read tries again.
        // A broken JSON file (no code) and a file that the user cannot open stay kept:
        // a new read gives the same result and one more warning for each request.
        if (code !== undefined && !PERSISTENT_ERROR_CODES.has(code)) onTransientError();
      }
      return NOT_SET_UP;
    }
  }

  async function writeToDisk(enabled: Provider[]): Promise<void> {
    await ensurePrivateDir(settingsDir, uid());
    const temp = path.join(settingsDir, `.${SETTINGS_FILE}.${process.pid}.${Date.now()}.tmp`);
    try {
      const body = { version: PROVIDERS_FILE_VERSION, enabled };
      await writeFile(temp, `${JSON.stringify(body)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temp, settingsFile);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  return {
    read() {
      if (cached) return cached;
      const run: Promise<ProviderSelection> = readFromDisk(() => {
        // A write can have replaced the cache in the meantime: keep that value
        if (cached === run) cached = undefined;
      });
      cached = run;
      return run;
    },
    write(enabled) {
      const run = writing.then(async () => {
        await writeToDisk(enabled);
        const selection: ProviderSelection = { configured: true, enabled: [...enabled] };
        cached = Promise.resolve(selection);
        return selection;
      });
      // A failed write does not block the next one
      writing = run.catch(() => undefined);
      return run;
    },
  };
}

let instance: ProviderSettings | undefined;

/** The settings of the app's own home folder (one per process) */
export function getProviderSettings(): ProviderSettings {
  instance ??= createProviderSettings({ home: os.homedir() });
  return instance;
}
