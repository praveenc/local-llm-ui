---
paths:
  - server/**/__tests__/**
---

1. Start each server test file with `// @vitest-environment node`. The default environment is jsdom.
2. Inject a temporary home folder when the code touches the home folder. A test that starts a real Vite server sets `HOME` to a temporary folder. The real `~/.local-llm-ui/` then cannot change the result.
3. Test a route through `createApiGuard()` and a real HTTP server. Test a cross-site request (403), a body that is not JSON (415), and a body over the limit (413).
4. Use the shared fakes in `server/__tests__/fixtures/` before you write a new one.

Example: `server/__tests__/provider-settings.test.ts`.
