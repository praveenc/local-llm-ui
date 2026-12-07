/**
 * Service for managing saved prompts. They live in the local server's database (design 0002).
 */
import type { CreateSavedPromptInput, SavedPrompt } from '../db';
import {
  IMPORTED_PROMPT_CATEGORY,
  PROMPT_FILE_MAX_BYTES,
  type PromptImportResult,
  isPromptFileName,
  parsePromptFile,
} from '../utils/promptImport';
import { call } from './storageClient';

class PromptsService {
  /**
   * Save a new prompt
   */
  async savePrompt(
    input: Omit<CreateSavedPromptInput, 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    // One prompt for one text: the server throws a conflict with the name of the saved prompt
    const prompt = await call('prompts.save', {
      name: input.name,
      content: input.content,
      category: input.category || 'default',
    });
    return prompt.id;
  }

  /**
   * Delete a prompt
   */
  async deletePrompt(id: string): Promise<void> {
    await call('prompts.delete', { id });
  }

  /**
   * Save each Markdown or text file as a prompt in the "imported" category. A file that is not a
   * prompt (another type, too large, no text) or that has the text of a saved prompt is skipped,
   * with the reason. The files are read in the browser: only the prompts go to the server.
   */
  async importFiles(files: readonly File[]): Promise<PromptImportResult> {
    const saved = new Set((await call('prompts.list', {})).map((p) => p.content.trim()));
    const result: PromptImportResult = { imported: [], skipped: [] };
    const prompts: SavedPrompt[] = [];
    const fileNames: string[] = [];
    const now = Date.now();

    for (const file of files) {
      const skip = (reason: PromptImportResult['skipped'][number]['reason']) =>
        result.skipped.push({ fileName: file.name, reason });
      if (!isPromptFileName(file.name)) {
        skip('type');
        continue;
      }
      if (file.size > PROMPT_FILE_MAX_BYTES) {
        skip('size');
        continue;
      }
      let text: string;
      try {
        text = await file.text();
      } catch {
        skip('read');
        continue;
      }
      const parsed = parsePromptFile(file.name, text);
      if (!parsed.ok) {
        skip(parsed.reason);
        continue;
      }
      // The same text twice, also in this import, is one prompt
      if (saved.has(parsed.content)) {
        skip('duplicate');
        continue;
      }
      saved.add(parsed.content);
      // One millisecond apart, so that the list (newest first) shows the files in their order
      const createdAt = new Date(now - prompts.length);
      prompts.push({
        id: crypto.randomUUID(),
        name: parsed.name,
        content: parsed.content,
        category: IMPORTED_PROMPT_CATEGORY,
        createdAt,
        updatedAt: createdAt,
      });
      fileNames.push(file.name);
    }

    if (prompts.length === 0) return result;
    // The server checks the text again: a prompt saved meanwhile (another tab) is a duplicate
    const late = new Set((await call('prompts.addMany', { prompts })).skipped);
    prompts.forEach((prompt, index) => {
      if (late.has(prompt.id))
        result.skipped.push({ fileName: fileNames[index], reason: 'duplicate' });
      else result.imported.push(prompt.name);
    });
    return result;
  }
}

export const promptsService = new PromptsService();
