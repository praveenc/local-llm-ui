---
paths:
  - e2e/**
---

1. Use the fakes in `e2e/fixtures.ts`. Do not use a real provider.
2. Give each chat that a scenario makes its own text. The scenarios of one run share one server database and run in parallel. A locator then finds only that chat.
3. A page error or a `console.error` fails the scenario.
4. The `setup` project runs `first-run.spec.ts` first. The other scenarios start after it.
5. `make e2e` builds only when `dist-server/main.js` is missing. Run `npm run build` after a server change.

Example: `e2e/chat.spec.ts`.
