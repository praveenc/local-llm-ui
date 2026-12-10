---
paths:
  - src/hooks/useChat.ts
  - src/components/chat/ChatContainer.tsx
  - server/acp/agent.ts
  - src/components/sidebar/MCPServerSettings.tsx
  - server/storage/repository.ts
  - server/mcp-manager.ts
---

Each of these files has more than 900 lines. Do not read the file whole.

1. Find the symbol with `grep -n '<symbol>' <file>`.
2. Read about 80 lines around the hit (`sed -n 'A,Bp' <file>`).

Section map of `src/hooks/useChat.ts`. The line numbers move: confirm each one with the `grep -n` anchor in brackets.

- 1-179: imports, `REQUEST_LIMIT`, `ChatModel`, the option types.
- 180-1394: `useChat`. In it, `sendMessage` is 268-1165: the user message and the Kiro session read (268-512), the provider route (`endpoint =`, 514-590), the SSE read loop (`while (true)`, 771-999), the save of the reply (1000-1085), and `catch`/`finally`.
- 1166-1394: `resendFrom`, `regenerate`, `retryLast`, `editAndResend`, `forkAndSend`, `rateMessage`.
- 1395-1587: module helpers (`savePartial`, the Kiro event checks, the file helpers).
- 1588-1707: `buildChatMessages`.
