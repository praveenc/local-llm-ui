# Your workspace

This guide tells you how to find, rename, and organize your chats, save prompts, and change the look of the app.

[← Back to README](../README.md)

## Contents

- [Find a chat](#find-a-chat)
- [Rename a chat](#rename-a-chat)
- [Saved prompts](#saved-prompts)
- [Themes and display](#themes-and-display)

## Find a chat

The conversation list groups the chats by the date of their last message: **Today**, **Yesterday**, **Previous 7 days**, **Previous 30 days**, and then one group for each month, for example **October**. A month of an earlier year also shows the year, for example **October 2025**.

Click a group heading to open or close the group. The app remembers which groups are open, also after a page reload. At first, Today, Yesterday, and Previous 7 days are open, and the older groups are closed. A closed group shows how many chats it has. While you scroll, the heading of the group stays at the top of the list.

Each chat shows the time of its last message at the right: the time of day for Today and Yesterday, the day of the week for Previous 7 days, and the date for older chats. Put the pointer on the time to see the full date. Put the pointer on the chat to see the **...** button, with **Rename** and **Delete**.

Type in **Search chats** at the top of the conversation list. The list shows only the chats whose title contains the text, and opens all the groups that have a match. The search also filters the [Kiro sessions](kiro.md#kiro-sessions). Push **Esc** to clear the search.

## Rename a chat

The app makes the title of a chat from your first message. To change it:

1. Open the chat.
2. Click the title in the header. You can also click **Rename chat** (the pencil button next to it), or use **Rename** in the **...** menu of the chat in the sidebar.
3. Type the new title and push **Enter**. A click outside the field also saves it. Push **Esc** to keep the old title.

An empty title is not saved. A rename does not move the chat to a different date group. A new chat has no title to rename until you send the first message.

## Saved prompts

To save a prompt, do one of these steps:

- Click **Saved Prompts** in the sidebar, then click **New prompt**. Type or paste the prompt in **Prompt Text**.
- Type the prompt in the chat input. Click **+** in the chat input, then click **Save text as prompt**.
- Put the pointer on one of your messages, and click the bookmark icon (**Save as prompt**) under it.

Then give the prompt a name and, if you want, a category. Click **Save**. You can save a text one time only: if a saved prompt has the same text, the dialog gives its name and **Save** is off.

To use a saved prompt from the chat input:

1. Type `/` at the start of the empty message box. A list of your saved prompts opens above the chat input.
2. To filter the list, type more of the prompt's name or category after the `/`. The list closes when no prompt matches, so a message that starts with `/` (for example a path) does not change.
3. Push the Up and Down arrow keys to select a prompt, then push Enter or Tab. You can also click the prompt. The prompt text goes into the message box, in place of the `/` text. Edit it if necessary, then send it.

Push Esc to close the list and keep your text. The list opens again after you delete the `/`.

To use a saved prompt from the toolbar:

1. Click the **Saved prompts** button (the bookmarks icon) in the chat input toolbar, next to the web search and MCP buttons.
2. Type in **Search prompts** to filter the list by name or category.
3. Click a prompt. The prompt text goes into the chat input. If the chat input already has text, the prompt goes after it. If the chat input already has the prompt, it is not added again.

Click **Manage prompts** at the bottom of the list to open the Saved Prompts dialog.

To use a saved prompt from the Saved Prompts dialog:

1. Click **Saved Prompts** in the sidebar, or click **Manage prompts** in the list of the **Saved prompts** button.
2. Find the prompt. You can search by name or content, and filter by category. The list shows 10 prompts on each page. To go to a different page, click **Previous**, **Next**, or a page number below the list. You can also push Tab to go to these buttons, and push Enter or Space.
3. Click the **Insert into chat** button in the row. The prompt text goes into the chat input. If the chat input already has text, the prompt goes after it.

To import prompts from files:

1. In the Saved Prompts dialog, click **Import**.
2. Select one or more Markdown (`.md`, `.markdown`) or text (`.txt`) files. Each file becomes one prompt in the `imported` category.
   - The name is the `title` in the file's front matter (the `---` lines at the top, as Obsidian writes them), or else the file name without its extension.
   - The front matter is not part of the prompt.
   - If the whole file is one fenced code block, the prompt is the text in the block.
3. A message tells you how many prompts the app imported. It names each file that it skipped, and the reason: a file of another type, a file larger than 256 KB, a file with no text, or a file with the same text as a saved prompt.

The app reads the files in your browser. It stores the prompts with your chats in `~/.local-llm-ui/data/` on your computer.

## Themes and display

To change the theme, click the palette button in the header and select a theme. In the same menu, select the appearance:

- **System** (the default): the app uses the light or dark setting of your system, and changes when the system setting changes.
- **Light** or **Dark**: the app always uses that variant.

The sun and moon button next to the palette button changes to the other variant with one click.

You can also select the theme in **Preferences → Display**. The same tab has two more settings:

- **Content density**: **Comfortable** is the default. **Compact** uses less space between messages and in the sidebar.
- **Avatar initials**: one or two letters that show next to your messages. Leave the field empty for no avatar.

![The Display tab of Preferences with the Cobaltz theme selected.](../.github/images/preferences-display.png)

| Theme | Light variant | Dark variant | Code colors (light / dark) |
|---|---|---|---|
| Neutral (default) | Light, teal accent | Dark, teal accent | GitHub Light / GitHub Dark |
| Cosmic Night | Light | Dark | One Light / One Dark Pro |
| [Cobaltz](https://github.com/praveenc/cobaltz) | Cobaltz Light, blue accent | Cobaltz, deep cobalt with a gold accent | Cobaltz Light / Cobaltz |
| [Rosé Pine](https://rosepinetheme.com/palette/) | Rosé Pine Dawn, pine accent | Rosé Pine, rose accent | Rosé Pine Dawn / Rosé Pine |

Replies use the Inter font and code uses JetBrains Mono. The app includes both fonts, so they look the same on all systems.

The app loads the syntax highlighter when the first code block shows, not when the page loads.

The app keeps all preferences in your browser. Preferences has no Save button. The footer says **Changes save automatically.** A setting saves when you change it, and the footer then shows **Saved**. A key or other typed text saves when you stop typing, when you go to a different field, or when you push **Enter**. Click **Done** or push **Esc** to close Preferences.
