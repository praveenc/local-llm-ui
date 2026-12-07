/**
 * The one-time import of the chats from IndexedDB (design 0002, §4).
 *
 * The init script makes the old Dexie database (`ChatConversationsDB`, Dexie version 4, which is
 * IndexedDB version 40) before the app loads. It adds the rows only when it makes the database,
 * so a reload does not add them again.
 */
import { expect, test } from './fixtures';

// A 1×1 PNG
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// The e2e type check has no DOM types: these are the parts of IndexedDB that the seed uses
interface SeedStore {
  createIndex(name: string, keyPath: string | string[], options: { multiEntry: boolean }): void;
  add(value: unknown): void;
}
interface SeedOpenRequest {
  result: {
    createObjectStore(name: string, options: { keyPath: string }): SeedStore;
    close(): void;
  };
  onupgradeneeded: () => void;
  onsuccess: () => void;
}

function seedOldDatabase(png: string) {
  const { indexedDB } = globalThis as unknown as {
    indexedDB: { open(name: string, version: number): SeedOpenRequest };
  };
  const request = indexedDB.open('ChatConversationsDB', 40);
  request.onupgradeneeded = () => {
    const idb = request.result;
    const store = (name: string, indexes: [string, string | string[], boolean?][]) => {
      const s = idb.createObjectStore(name, { keyPath: 'id' });
      for (const [index, keyPath, multiEntry] of indexes) {
        s.createIndex(index, keyPath, { multiEntry: !!multiEntry });
      }
      return s;
    };
    const conversations = store('conversations', [
      ['createdAt', 'createdAt'],
      ['updatedAt', 'updatedAt'],
      ['status', 'status'],
      ['providers', 'providers', true],
      ['models', 'models', true],
      ['kiro.sessionId', 'kiro.sessionId'],
    ]);
    const messages = store('messages', [
      ['conversationId', 'conversationId'],
      ['[conversationId+sequence]', ['conversationId', 'sequence']],
      ['createdAt', 'createdAt'],
    ]);
    const prompts = store('savedPrompts', [
      ['name', 'name'],
      ['category', 'category'],
      ['createdAt', 'createdAt'],
    ]);
    const attachments = store('attachments', [
      ['messageId', 'messageId'],
      ['conversationId', 'conversationId'],
    ]);

    // Recent, so the chats show in the open "Today" group of the sidebar
    const at = (seconds: number) => new Date(Date.now() - (10 - seconds) * 1000);
    const chat = (id: string, title: string, minutes: number) => ({
      id,
      title,
      createdAt: at(minutes),
      updatedAt: at(minutes),
      status: 'active',
      messageCount: 2,
      providers: ['ollama'],
      models: ['e2e-model:1b'],
    });
    const message = (id: string, conversationId: string, sequence: number, content: string) => ({
      id,
      conversationId,
      role: sequence === 0 ? 'user' : 'assistant',
      content,
      sequence,
      createdAt: at(sequence),
      provider: 'ollama',
      modelId: 'e2e-model:1b',
      modelName: 'e2e-model:1b',
    });
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));

    conversations.add(chat('import-c1', 'Imported photo chat', 2));
    conversations.add(chat('import-c2', 'Imported text chat', 1));
    messages.add({
      ...message('import-m1', 'import-c1', 0, 'Look at this'),
      attachments: [
        { id: 'import-f1', name: 'dot.png', format: 'png', sizeBytes: bytes.length, kept: true },
      ],
    });
    messages.add(message('import-m2', 'import-c1', 1, 'A small dot.'));
    messages.add(message('import-m3', 'import-c2', 0, 'Hello'));
    messages.add(message('import-m4', 'import-c2', 1, 'Hello from the old chat.'));
    attachments.add({
      id: 'import-f1',
      messageId: 'import-m1',
      conversationId: 'import-c1',
      name: 'dot.png',
      mediaType: 'image/png',
      size: bytes.length,
      data: bytes.buffer,
    });
    prompts.add({
      id: 'import-p1',
      name: 'Imported prompt',
      content: 'Explain this.',
      category: 'General',
      createdAt: at(0),
      updatedAt: at(0),
    });
  };
  request.onsuccess = () => request.result.close();
}

test('the chats move from IndexedDB to the server one time', async ({ page }) => {
  await page.addInitScript(seedOldDatabase, PNG);
  // Hold the first batch, so the screen stays long enough to check it
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/storage/import.batch', async (route) => {
    await held;
    await route.fallback();
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Moving your chats' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Chats moved' })).toHaveAttribute(
    'aria-valuetext',
    '0 of 2 chats'
  );
  release();

  const conversations = page.getByRole('navigation', { name: 'Conversations' });
  await expect(
    conversations.getByRole('button', { name: 'Imported text chat', exact: true })
  ).toBeVisible();

  // The file comes from the server, not from IndexedDB
  const file = page.waitForResponse(
    (r) => r.url().endsWith('/api/storage/files/import-f1') && r.status() === 200
  );
  await conversations.getByRole('button', { name: 'Imported photo chat', exact: true }).click();
  await file;
  const chat = page.getByRole('main');
  await expect(chat.getByText('A small dot.')).toBeVisible();
  await expect(chat.getByRole('img', { name: 'dot.png' })).toBeVisible();

  // The flag is set: a reload goes straight to the app
  await page.reload();
  await expect(
    conversations.getByRole('button', { name: 'Imported photo chat', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Moving your chats' })).toHaveCount(0);
});

test('with no old database, the app shows no import screen', async ({ page }) => {
  const imports: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/storage/import.')) imports.push(r.url());
  });

  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Moving your chats' })).toHaveCount(0);
  expect(imports).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('local-llm-ui-storage-import'))).toContain(
    '"conversations":0'
  );
});
