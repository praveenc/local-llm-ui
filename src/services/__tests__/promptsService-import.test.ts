/**
 * Import of prompt files, with the real database (fake-indexeddb)
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '../../db';
import { PROMPT_FILE_MAX_BYTES } from '../../utils/promptImport';
import { promptsService } from '../promptsService';

const file = (name: string, text: string) => new File([text], name, { type: 'text/plain' });

beforeEach(async () => {
  await db.savedPrompts.clear();
});

describe('promptsService.importFiles', () => {
  it('saves each file as a prompt in the imported category, in file order', async () => {
    const result = await promptsService.importFiles([
      file('First.md', '---\ntitle: The first\n---\nOne'),
      file('second.txt', 'Two'),
    ]);
    expect(result).toEqual({ imported: ['The first', 'second'], skipped: [] });

    const stored = await db.savedPrompts.orderBy('createdAt').reverse().toArray();
    expect(stored.map(({ name, content, category }) => ({ name, content, category }))).toEqual([
      { name: 'The first', content: 'One', category: 'imported' },
      { name: 'second', content: 'Two', category: 'imported' },
    ]);
  });

  it('skips other types, large files, empty files, and text that is already saved', async () => {
    await promptsService.savePrompt({ name: 'Saved', content: 'Same text', category: 'default' });
    const result = await promptsService.importFiles([
      file('photo.png', 'x'),
      new File([new Uint8Array(PROMPT_FILE_MAX_BYTES + 1)], 'big.md'),
      file('empty.md', '---\ntitle: x\n---\n'),
      file('again.md', '  Same text \n'),
      file('new.md', 'New text'),
      file('new copy.md', 'New text'),
    ]);
    expect(result).toEqual({
      imported: ['new'],
      skipped: [
        { fileName: 'photo.png', reason: 'type' },
        { fileName: 'big.md', reason: 'size' },
        { fileName: 'empty.md', reason: 'empty' },
        { fileName: 'again.md', reason: 'duplicate' },
        { fileName: 'new copy.md', reason: 'duplicate' },
      ],
    });
    expect(await db.savedPrompts.count()).toBe(2);
  });

  it('saves nothing when no file is a prompt', async () => {
    const result = await promptsService.importFiles([file('a.pdf', 'x')]);
    expect(result.imported).toEqual([]);
    expect(await db.savedPrompts.count()).toBe(0);
  });
});

describe('promptsService.savePrompt', () => {
  it('refuses a text that is already saved, also with other spaces around it', async () => {
    await promptsService.savePrompt({ name: 'First', content: 'Same text', category: 'default' });
    await expect(
      promptsService.savePrompt({ name: 'Second', content: ' Same text\n', category: 'default' })
    ).rejects.toThrow('This text is already saved as "First"');
    expect(await db.savedPrompts.count()).toBe(1);
  });
});
