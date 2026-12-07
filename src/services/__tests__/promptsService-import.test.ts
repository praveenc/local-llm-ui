/**
 * Import of prompt files, with the real database (SQLite in memory)
 */
import { describe, expect, it } from 'vitest';

import { countRows, withInMemoryStorage } from '../../test/storageHarness';
import { PROMPT_FILE_MAX_BYTES } from '../../utils/promptImport';
import { promptsService } from '../promptsService';
import { call } from '../storageClient';

withInMemoryStorage();

const file = (name: string, text: string) => new File([text], name, { type: 'text/plain' });

describe('promptsService.importFiles', () => {
  it('saves each file as a prompt in the imported category, in file order', async () => {
    const result = await promptsService.importFiles([
      file('First.md', '---\ntitle: The first\n---\nOne'),
      file('second.txt', 'Two'),
    ]);
    expect(result).toEqual({ imported: ['The first', 'second'], skipped: [] });

    const stored = await call('prompts.list', {});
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
    expect((await countRows()).prompts).toBe(2);
  });

  it('saves nothing when no file is a prompt', async () => {
    const result = await promptsService.importFiles([file('a.pdf', 'x')]);
    expect(result.imported).toEqual([]);
    expect((await countRows()).prompts).toBe(0);
  });
});

describe('promptsService.savePrompt', () => {
  it('refuses a text that is already saved, also with other spaces around it', async () => {
    await promptsService.savePrompt({ name: 'First', content: 'Same text', category: 'default' });
    await expect(
      promptsService.savePrompt({ name: 'Second', content: ' Same text\n', category: 'default' })
    ).rejects.toThrow('This text is already saved as "First"');
    expect((await countRows()).prompts).toBe(1);
  });
});
