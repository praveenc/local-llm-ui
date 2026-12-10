---
paths:
  - src/hooks/**/__tests__/**
  - src/services/**/__tests__/**
---

1. Call `withInMemoryStorage()` from `src/test/storageHarness.ts` in a test that reads or writes chats, messages, files, or saved prompts. Do not use fake-indexeddb.
2. It gives each test a new SQLite database in memory, with the real op handlers.
3. Seed rows through the services or `seedRows()`.
4. The storage hooks need no `QueryClientProvider`. Other TanStack Query hooks need one.

Example: `src/hooks/__tests__/useConversation.test.tsx`.
