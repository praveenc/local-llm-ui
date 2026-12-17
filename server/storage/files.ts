/**
 * The bytes of the attached files on disk (design 0002, D2-1, section 3):
 * `data/files/<conversationId>/<fileId>`. Both ids pass the D2-14 check before they get here, so
 * a path never comes from the browser. A file is written to a temp name in the same folder, then
 * renamed. Folders are 0700 and files 0600.
 */
import { createHash, randomUUID } from 'crypto';
import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { join } from 'path';

import { ensurePrivateDirSync } from '../private-files.ts';

export interface FileStore {
  path(conversationId: string, id: string): string;
  /** Writes the bytes and returns their sha256 (hex) */
  write(conversationId: string, id: string, data: ArrayBuffer): string;
  copy(
    from: { conversationId: string; id: string },
    to: { conversationId: string; id: string }
  ): void;
  /** Removes the files; a missing file is no error */
  remove(paths: readonly string[]): void;
  removeConversation(conversationId: string): void;
  removeAll(): void;
  /** Removes each file and folder that has no row (`known(conversationId, id)` is false) */
  sweep(known: (conversationId: string, id: string) => boolean): number;
}

export function createFileStore(dir: string): FileStore {
  const folder = (conversationId: string) => {
    const path = join(dir, conversationId);
    ensurePrivateDirSync(path, process.getuid?.());
    return path;
  };
  /** Writes through a temp name, so a reader never sees half a file */
  const place = (target: string, fill: (temp: string) => void) => {
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      fill(temp);
      renameSync(temp, target);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  };
  const path = (conversationId: string, id: string) => join(dir, conversationId, id);

  return {
    path,
    write(conversationId, id, data) {
      const target = join(folder(conversationId), id);
      const bytes = new Uint8Array(data);
      place(target, (temp) => writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' }));
      return createHash('sha256').update(bytes).digest('hex');
    },
    copy(from, to) {
      const target = join(folder(to.conversationId), to.id);
      place(target, (temp) => {
        copyFileSync(path(from.conversationId, from.id), temp, constants.COPYFILE_EXCL);
        chmodSync(temp, 0o600);
      });
    },
    remove(paths) {
      for (const file of paths) rmSync(file, { force: true });
    },
    removeConversation(conversationId) {
      rmSync(join(dir, conversationId), { recursive: true, force: true });
    },
    removeAll() {
      for (const name of readdirSync(dir))
        rmSync(join(dir, name), { recursive: true, force: true });
    },
    sweep(known) {
      let removed = 0;
      for (const conversationId of readdirSync(dir)) {
        const sub = join(dir, conversationId);
        // lstat: a link is removed itself, never followed into another folder
        if (!lstatSync(sub).isDirectory()) {
          rmSync(sub, { force: true });
          removed++;
          continue;
        }
        for (const id of readdirSync(sub)) {
          if (known(conversationId, id)) continue;
          rmSync(join(sub, id), { recursive: true, force: true });
          removed++;
        }
        if (readdirSync(sub).length === 0) rmSync(sub, { recursive: true, force: true });
      }
      return removed;
    },
  };
}
