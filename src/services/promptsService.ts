/**
 * Service for managing saved prompts in Dexie DB
 */
import { db } from '../db';
import type { CreateSavedPromptInput, SavedPrompt } from '../db';
import {
  IMPORTED_PROMPT_CATEGORY,
  PROMPT_FILE_MAX_BYTES,
  type PromptImportResult,
  isPromptFileName,
  parsePromptFile,
} from '../utils/promptImport';

class PromptsService {
  /**
   * Save a new prompt
   */
  async savePrompt(
    input: Omit<CreateSavedPromptInput, 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    // One prompt for one text (the Save Prompt dialog says this before you click Save)
    const content = input.content.trim();
    const same = (await db.savedPrompts.toArray()).find((p) => p.content.trim() === content);
    if (same) throw new Error(`This text is already saved as "${same.name}"`);

    const now = new Date();
    const id = crypto.randomUUID();

    const prompt: SavedPrompt = {
      id,
      name: input.name,
      content: input.content,
      category: input.category || 'default',
      createdAt: now,
      updatedAt: now,
    };

    await db.savedPrompts.add(prompt);
    return id;
  }

  /**
   * Get all saved prompts
   */
  async getAllPrompts(): Promise<SavedPrompt[]> {
    return db.savedPrompts.orderBy('createdAt').reverse().toArray();
  }

  /**
   * Get prompts by category
   */
  async getPromptsByCategory(category: string): Promise<SavedPrompt[]> {
    const prompts = await db.savedPrompts.where('category').equals(category).toArray();
    return prompts.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /**
   * Search prompts by name (case-insensitive contains)
   */
  async searchPrompts(searchTerm: string, category?: string): Promise<SavedPrompt[]> {
    const lowerSearch = searchTerm.toLowerCase();

    let prompts = await db.savedPrompts.toArray();

    // Filter by search term
    if (searchTerm) {
      prompts = prompts.filter(
        (p) =>
          p.name.toLowerCase().includes(lowerSearch) ||
          p.content.toLowerCase().includes(lowerSearch)
      );
    }

    // Filter by category if provided
    if (category && category !== 'all') {
      prompts = prompts.filter((p) => p.category === category);
    }

    // Sort by createdAt descending
    return prompts.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /**
   * Get a single prompt by ID
   */
  async getPromptById(id: string): Promise<SavedPrompt | undefined> {
    return db.savedPrompts.get(id);
  }

  /**
   * Update a prompt
   */
  async updatePrompt(
    id: string,
    updates: Partial<Pick<SavedPrompt, 'name' | 'content' | 'category'>>
  ): Promise<void> {
    await db.savedPrompts.update(id, {
      ...updates,
      updatedAt: new Date(),
    });
  }

  /**
   * Delete a prompt
   */
  async deletePrompt(id: string): Promise<void> {
    await db.savedPrompts.delete(id);
  }

  /**
   * Save each Markdown or text file as a prompt in the "imported" category. A file that is not a
   * prompt (another type, too large, no text) or that has the text of a saved prompt is skipped,
   * with the reason. The files stay in the browser: nothing goes to the server.
   */
  async importFiles(files: readonly File[]): Promise<PromptImportResult> {
    const saved = new Set((await db.savedPrompts.toArray()).map((p) => p.content.trim()));
    const result: PromptImportResult = { imported: [], skipped: [] };
    const prompts: SavedPrompt[] = [];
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
      result.imported.push(parsed.name);
    }

    if (prompts.length > 0) await db.savedPrompts.bulkAdd(prompts);
    return result;
  }

  /**
   * Get all unique categories
   */
  async getCategories(): Promise<string[]> {
    const prompts = await db.savedPrompts.toArray();
    const categories = new Set(prompts.map((p) => p.category));
    return Array.from(categories).sort();
  }
}

export const promptsService = new PromptsService();
