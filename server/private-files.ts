/**
 * Helpers for the files that the server keeps in the app's own folders (`~/.local-llm-ui/`).
 * A folder is 0700 and belongs to the user (SEC-21, SEC-25).
 */
import { type Stats, chmodSync, lstatSync, mkdirSync, statSync } from 'fs';
import { chmod, lstat, mkdir, stat } from 'fs/promises';

/** The `code` of a Node file error (for example `ENOENT`), or undefined */
export const errorCode = (error: unknown) =>
  error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;

/** A folder of the app is not a folder, or belongs to another user */
export class PrivateDirError extends Error {
  // No parameter property: the server also runs with `node --experimental-strip-types`
  readonly reason: 'not-folder' | 'not-owned';
  constructor(reason: 'not-folder' | 'not-owned') {
    super(reason === 'not-owned' ? 'belongs to another user' : 'is not a folder');
    this.reason = reason;
  }
}

/**
 * Makes a folder of the app with mode 0700, and checks that the user owns it (D28, SEC-21).
 *
 * A symlink is followed (a dotfile manager can link `~/.local-llm-ui`), but the app never changes
 * the mode of a folder that it reached through a link: it sets 0700 only on a folder that it
 * creates now, or on a real folder that is already there (this repairs a loose mode). The owner
 * check follows the link, so a link to a folder of another user is still refused. A dangling link
 * makes `mkdir` fail; the caller turns that into its own plain error.
 */
export async function ensurePrivateDir(dir: string, owner: number | undefined): Promise<void> {
  // Only a missing path counts as new; any other error (EACCES, ELOOP, ENOTDIR) is thrown
  const before = await lstat(dir).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  });
  // Not atomic: a process of the same user can swap the path for a link between these calls.
  // SEC-21 accepts this race (the same user can already change the folder and its files).
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await stat(dir);
  if (!info.isDirectory()) throw new PrivateDirError('not-folder');
  if (owner !== undefined && info.uid !== owner) {
    throw new PrivateDirError('not-owned');
  }
  // mkdir sets the mode only on a folder that it creates, and a real folder can have a loose mode
  if (before === undefined || (before.isDirectory() && !before.isSymbolicLink())) {
    await chmod(dir, 0o700);
  }
}

/** `ensurePrivateDir` for the code that must stay synchronous (the database open, D2-2) */
export function ensurePrivateDirSync(dir: string, owner: number | undefined): void {
  let before: Stats | undefined;
  try {
    before = lstatSync(dir);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = statSync(dir);
  if (!info.isDirectory()) throw new PrivateDirError('not-folder');
  if (owner !== undefined && info.uid !== owner) throw new PrivateDirError('not-owned');
  if (before === undefined || (before.isDirectory() && !before.isSymbolicLink())) {
    chmodSync(dir, 0o700);
  }
}
