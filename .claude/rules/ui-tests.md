---
paths:
  - src/components/**/__tests__/**
  - src/layout/**/__tests__/**
---

1. Give a component that calls a TanStack Query hook a `QueryClientProvider`. Many component tests render without one.
2. Instead, pass the data as a prop, or mock the hook.
3. Query by role and accessible name, for example `getByRole('button', { name: 'Retry' })`. Do not query by class name.
4. Test the behavior that a user sees.

Example: `src/components/chat/__tests__/SavePromptDialog.test.tsx` mocks the service and queries by role.
