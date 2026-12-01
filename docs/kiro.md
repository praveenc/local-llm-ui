# Kiro

This guide tells you how to sign in to Kiro, chat with Kiro, and continue your Kiro sessions in the app.

[← Back to README](../README.md)

## Contents

- [Set up Kiro](#set-up-kiro)
- [Chat with Kiro](#chat-with-kiro)
- [Choose the folder and the default agent](#choose-the-folder-and-the-default-agent)
- [Choose the agent and the options](#choose-the-agent-and-the-options)
- [Answer Kiro's questions](#answer-kiros-questions)
- [Kiro sessions](#kiro-sessions)

## Set up Kiro

[Kiro CLI](https://kiro.dev/docs/cli/) 3 gives access to Kiro's agents and models from your computer. The app uses the `kiro-cli` that you use in the terminal. Kiro CLI 2 is not supported.

1. Install Kiro CLI 3. See [the Kiro CLI documentation](https://kiro.dev/docs/cli/).
2. Open **Preferences → Providers**. The **Kiro** row shows **Not signed in**.
3. Click **Sign in**. Select **AWS Builder ID** or **IAM Identity Center**, and click **Continue**. For IAM Identity Center, also type your start URL and the Region.
4. The sign-in page opens in a new browser tab. Make sure that the page shows the same code as the Kiro row, then approve the sign-in.
5. The Kiro row shows **Signed in**, with the account, the sign-in method, and the Kiro CLI version.

The sign-in stops when you click **Cancel**, when you close or reload the page, or after 10 minutes. It also stops when you turn Kiro off, or when you sign in in a terminal. If you turn Kiro off during the sign-in, Kiro does not become the default provider. You can also sign in in a terminal with `kiro-cli login`, then click **Check again**.

If you select Kiro as the default provider while you are signed out, the app opens the sign-in form. Kiro becomes the default provider when that sign-in is complete.

To sign out, click **Sign out** in the Kiro row. This also signs out Kiro CLI in your terminals and in other apps on the same computer.

The app shows the Kiro row only when it finds `kiro-cli`. It looks in these places, in this order:

1. The path in the `LOCAL_LLM_UI_KIRO_CLI` environment variable, for example `LOCAL_LLM_UI_KIRO_CLI=/opt/kiro/kiro-cli npm run dev`.
2. `~/.local/bin/kiro-cli`, the usual install folder.
3. Each folder in `PATH`.

The app runs Kiro CLI on the computer that runs `npm run dev`, as it does with AWS credentials. When you open the app through a tunnel, the sign-in page opens on your desktop, and Kiro CLI on the host gets the sign-in.

## Chat with Kiro

When you are signed in, the model picker has a **Kiro** group with Kiro's models, for example **Claude Opus 5.5** and **GPT 5.6 Sol**. Put the pointer on a model to see its description and its credit rate, for example **2× credits**.

Kiro is an agent, not only a model. Each chat with Kiro is a Kiro session, the same as a session in the terminal:

- Kiro keeps the history of the session. The app sends only your new message. When a chat has messages that Kiro has not seen (for example replies from a different model), the app sends them once, before your message.
- Kiro works in a folder on your computer. New chats use `~/.local-llm-ui/kiro` unless you choose a different folder. Its tools can read and change files and run commands there. See [Choose the folder and the default agent](#choose-the-folder-and-the-default-agent).
- Kiro asks before it runs some tools. The question shows in the step above the answer. See [Answer Kiro's questions](#answer-kiros-questions).
- Kiro uses its own tools and MCP servers. For a Kiro model, the chat input does not show web search, MCP tools, inference settings, or **Add photos or files**.
- The steps above the answer show what Kiro did. A step that loads an MCP tool says **Load tool** and the tool name, and its tooltip names the MCP server. A step that loads a skill says **Use skill** and the skill name. A different Kiro step that has no name says **Tool**. The line above the answer counts these steps as tool loads and skill loads.
- A step that reads or writes a file shows only the file name, also in its tooltip. The full path can hold your home folder and Kiro's session ids, and a tooltip can show in a screenshot.
- The chat input shows **Agent** and **Options** for Kiro. See [Choose the agent and the options](#choose-the-agent-and-the-options).
- **Regenerate** does not show on Kiro replies, because Kiro cannot remove a reply from its session.
- **Stop** stops the reply and ends an open question. A tool call that has already started can continue to its end.
- When a chat still has its automatic title, Kiro's short title replaces it.

The **Kiro** row in **Preferences → Providers** also shows your Kiro plan and your credits, for example `Kiro Power · 1,250 of 10,000 credits used · resets 1 Dec`. If you use more credits than the limit, the line also shows how many are over, for example `· 250 over the limit`. The app asks Kiro for these numbers and keeps them for 5 minutes. If Kiro does not give them, the line does not show.

The first Kiro reply after a start takes a few seconds more: the app starts Kiro CLI, and Kiro CLI starts your MCP servers. The reply shows **Starting Kiro…** until then. Kiro CLI stops after 10 minutes without use.

**Delete** removes a chat from the app only. The Kiro session stays on disk, and `kiro-cli --resume-picker` can still open it.

Kiro sessions that you made in the terminal can show in the sidebar. See [Kiro sessions](#kiro-sessions). After each reply, the app lets go of the session, so that you can continue it in the terminal. This is also true after an error or a **Stop**. If a terminal holds the session, Kiro refuses the message, and the chat shows Kiro's own text, for example "This session is loaded in another program". Close the session in the terminal, then click **Retry**.

## Choose the folder and the default agent

When you are signed in, the Kiro row in **Preferences → Providers** has two settings for new chats. Each setting saves when you change it.

**Folder for new Kiro chats**

Kiro's tools read files and run commands in this folder. Kiro asks before it runs a command or writes a file.

1. Click the field and type the full path of a folder, for example `~/projects/demo`. A path that starts with `~/` is a folder in your home folder.
2. Stop typing, push **Enter**, or click outside the field. The setting saves, and the row says **Saved**.
3. To go back to `~/.local-llm-ui/kiro`, click **Use the default**.

The rules for the folder:

- The folder must exist. The app does not make it.
- You must own the folder, and you must be able to write to it.
- The folder cannot be your home folder itself. Choose a folder inside it.
- The folder cannot be a system folder, for example `/etc`, `/usr`, or `/var`, or a folder inside one.
- The folder cannot be inside `~/.kiro`, `~/.aws`, `~/.ssh`, `~/.config`, or `~/.local-llm-ui`, and it cannot hold one of them.
- If a rule fails, the row says **Not saved.** and the reason. The app keeps the folder that it had.

The app keeps the setting in `~/.local-llm-ui/kiro-settings.json` on the computer that runs `npm run dev`, not in your browser. If you delete the folder later, new Kiro chats show a message and ask you to choose a different folder. If you delete the default folder `~/.local-llm-ui/kiro`, the app makes it again the next time that Kiro CLI starts.

The folder is where Kiro starts. It is not a sandbox: Kiro's tools can reach other files. With kiro-cli 3.8.0, a read of a file in the folder ran without a question, and a read of a file outside the folder asked (see [Answer Kiro's questions](#answer-kiros-questions)).

The folder applies to new chats only. A chat that you already started, and a session that you open from the sidebar, keep the folder of their own Kiro session.

**Default agent**

Click **Default agent**, search the list if you want, and select an agent. The first entry, **Kiro's default**, means that you have no preference.

- A new Kiro chat then starts with this agent. The **Agent** button in the chat input shows it before you send the first message. You can pick a different agent for that chat.
- A chat that you already started, and a session that you open from the sidebar, keep their own agent.
- An agent can have its own rules that run some tools without a question. When you pick an agent, you accept its rules.
- If Kiro no longer lists the agent, the row says "This agent is no longer in Kiro's list." New chats then use Kiro's default.
- An agent that you make in the terminal shows the next time that you open the list.

The app keeps the default agent in your browser.

## Choose the agent and the options

For a Kiro model, the right side of the chat input shows two controls. A control shows only when Kiro lists it.

- **Agent** shows the agent that the chat uses. Click it to see a list with the name and the description of each agent, and **Current** on the agent that the chat uses. Type in **Search agents** to filter the list. Kiro's default agent is the first one. The list also has the agents that you made for Kiro in the terminal. In a new chat, an agent that you make in the terminal shows the next time that you open the list. The app asks Kiro again at most once a minute. A chat that you already started keeps the list of its own Kiro session. When the name is long, the button cuts it, and the tooltip shows the full name.
- **Options** (the sliders button) opens a menu with the other options of the session. Each option has Kiro's name, Kiro's help text, and its values. **Current** shows on the value that the chat uses. Kiro 3.6 lists these options: Memory reflection, Autopilot, Session messaging, and Content Collection. The options depend on your Kiro CLI version.

The model picker and the thinking button keep their own places. They are not in the **Options** menu.

How a change works:

- A change applies to the next message in the chat. The app sends the change with the message, and Kiro takes it before it answers.
- A new chat starts with Kiro's own values, except Content Collection (see below).
- The agent and the options stay with the Kiro session. After a reload, the chat shows the same values. A session that you open from the sidebar shows its own values.
- A pick that you have not sent yet also stays with the chat after a reload.
- Content Collection is one value for all Kiro chats. A change applies to all Kiro chats until Kiro CLI stops, and the **Options** menu says so under the option. A new chat does not set it back.
- If you change an option in the terminal, the app does not change it back. After the next reply, the chat shows the value that Kiro reports.
- If Kiro does not take a value, the reply fails and the chat shows a short message, for example "Kiro did not change Autopilot. Try again." The app sends only values that Kiro lists.

To turn Autopilot off for a chat, open **Options** and select **Supervised** under **Autopilot**. Supervised is Kiro's name for Autopilot off. See [Answer Kiro's questions](#answer-kiros-questions) for what changes.

An agent can have its own rules that run some tools without a question. This is the same as in the terminal. When you pick an agent, you accept its rules.

## Answer Kiro's questions

Kiro works as it does in the terminal. Its default agent runs Autopilot, so these rules apply:

- Kiro reads a file in the folder without a question. With kiro-cli 3.8.0, a read of a file outside the folder asked.
- Kiro asks before it runs a shell command.
- Kiro asks before it writes a file.
- Kiro asks before it uses an MCP tool or loads a skill. In a check with kiro-cli 3.8.0, Kiro asked also with Autopilot on.

In the same check, a read of a file in the folder did not ask, also with Autopilot off. A read of a file outside the folder asked, with Autopilot on. Before the first call of an MCP tool in a session, Kiro loads the tool. This load step did not ask, with Autopilot on or off. The tool call after it asked.

When Kiro asks, the step above the answer opens by itself, and the line above the answer says **Waiting for your answer**. If you are in a different chat, a toast tells you that Kiro waits, and **Open** takes you to the question. The question is under the tool line. It says what Kiro wants, for example "Kiro wants to run", and shows the whole command as code. A long command scrolls in its box. If Kiro sends a command that is longer than 2,000 characters, a line under the box says that only the start shows. Under the question are Kiro's own buttons, in Kiro's order. A shell command or a file write shows **Allow**, **Always allow**, **Deny**, and **Always deny**. Click one button to answer. Kiro waits for your answer, and the reply continues after it.

After your answer, the step says what you chose: **Allowed**, **You chose Always allow**, **Denied**, or **You chose Always deny**. After an **Always** answer, the tooltip of these words and the opened step say "Kiro keeps this rule. It may not cover other commands or tools." When you deny a tool, the step does not say **Failed**, and the line above the answer says, for example, `1 denied`. A tool that fails for a different reason still says **Failed**.

Some points to know:

- Kiro keeps the **Always** rules, not the app, and Kiro decides which calls a rule covers. If Kiro asks again, the rule did not cover that call. A check with kiro-cli 3.8.0 found these results:
  - **Always allow** for `echo probe-alpha` did not cover `echo probe-beta`. Kiro asked again for the different command.
  - **Always allow** for an MCP tool covered the next call of the same tool with different arguments, in the same session.
  - Each question offers the scopes session, workspace, and user. The question does not say which scope **Always allow** uses.
- With Autopilot off, a file write asks twice. First Kiro asks for the write. Then it asks **Review changes**, with **Accept changes** and **Reject changes**. Both questions show in the step of the write. To turn Autopilot off for a chat, see [Choose the agent and the options](#choose-the-agent-and-the-options).
- **Stop** ends an open question. The step says **Not answered**, and Kiro counts it as one **Deny**. A reload or a closed page ends the question in the same way, and the app does not save that reply.
- A question that has no answer for 10 minutes also ends. Kiro then gets a **Deny**, and the step says **Not answered**.
- Kiro asks one question at a time in a session.
- If the app cannot send your answer, the step says why, and the buttons work again.

Each answer shows in the chat after a reload.

## Kiro sessions

If you use Kiro in the terminal, the sidebar can list your Kiro sessions. You can open one in the app and continue it there.

To turn the list on:

1. Open **Preferences → Providers** and sign in to Kiro.
2. In the Kiro row, click **Show** when the app asks "Show your Kiro sessions in the sidebar?". Click **Not now** to keep the list off.
3. To change the choice later, use the switch **Show Kiro sessions in the sidebar** in the same row.

The **Kiro sessions** section is below **Conversations**. It uses the same date groups, and each row also shows the name of the session's folder. Use the menu in the section header to select **Last 7 days** (the default), **Last 30 days**, or **All**. The app keeps your choice. The list updates when you come back to the window and each minute while the page is open. While the section is on, Kiro CLI keeps running for this reason.

The list comes from Kiro, not from files that the app reads. Kiro CLI also lists sessions that tools make for themselves, so some rows can have titles that you did not write. The list hides sessions that were never used. A session that is already in **Conversations** does not show in this section.

To open a session:

1. Click the session. The row says **Importing…** while Kiro sends the session.
2. The chat shows the messages, the thinking, the tool steps, and the credits of each reply. The session moves to **Conversations**. **Agent** and **Options** show the values of the session.
3. Type a message. The chat continues the same Kiro session in its own folder, and Kiro knows the earlier messages.

Some limits apply to an import:

- The app leaves out images, and says how many.
- For a very long session, the app leaves out the oldest turns, and says how many. The limit is 16 MB of imported text for each session. The app keeps the newest turns.
- The app cuts each tool output to 8,000 characters.

To continue a session in both places:

- Before each message that you send in the chat, and when you open the chat, the app asks Kiro whether the session changed. When you made new turns in the terminal, the app adds them at the end first, in Kiro's order, and then sends your message. While the app asks, the chat can say **Checking the Kiro session…**, and while it adds the turns, **Adding the new Kiro turns…**.
- The check when you open a chat runs only while the **Kiro sessions** section is on. The check before a message also runs when the section is off.
- A chat from before 1.3.0 counts its turns the first time that you open it. The app adds the turns that you make in the terminal after that, but not the turns from before that open.
- The terminal can use the session after the app's reply. If the terminal holds the session when you send a message in the app, the chat shows Kiro's text about the other program. Close the session in the terminal and click **Retry**.

**Delete** removes the chat from the app only. Kiro keeps the session and its files, and the session shows in the **Kiro sessions** section again.
