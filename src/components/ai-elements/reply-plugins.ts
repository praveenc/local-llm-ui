/**
 * Rehype plugins for replies: Streamdown's defaults, except that no remote image loads.
 *
 * A reply can carry an image URL the model was led to write, for example by a prompt
 * injection in a web search result or an MCP tool output. The browser fetches it as soon
 * as it renders, with no click, so the URL's query string could send conversation text to
 * that server. Streamdown's sanitize step already drops data: and blob: image sources, so
 * replies show no images at all. Links stay as they are: Streamdown asks before opening one.
 */
import remarkBreaks from 'remark-breaks';
import { type StreamdownProps, defaultRehypePlugins, defaultRemarkPlugins } from 'streamdown';

type RehypePlugins = NonNullable<StreamdownProps['rehypePlugins']>;
// A plugin tuple is [plugin, options]; this is the plugin part
type RehypePlugin = Extract<RehypePlugins[number], readonly unknown[]>[0];

const [harden, hardenOptions] = defaultRehypePlugins.harden as [RehypePlugin, object];

export const replyRehypePlugins: RehypePlugins = [
  defaultRehypePlugins.raw,
  defaultRehypePlugins.sanitize,
  [
    harden,
    {
      ...hardenOptions,
      // No prefixes, so every http(s) image becomes "[Image blocked: <alt>]"
      allowedImagePrefixes: [],
      // Same look as Streamdown's "Image not available" fallback
      blockedImageClass: 'text-muted-foreground text-xs italic',
    },
  ],
];

type RemarkPlugins = NonNullable<StreamdownProps['remarkPlugins']>;

/**
 * Remark plugins for replies, your own messages, and the thinking text.
 *
 * A single line break in the text shows as a line break, as in a GitHub comment. In plain
 * Markdown, a single line break shows as a space, so "1\n2\n3" would show as "1 2 3".
 *
 * The remarkPlugins prop of Streamdown replaces its defaults. The defaults (GFM tables and
 * the code block data) must stay in this list, or tables stop working. Streamdown compares
 * the prop by reference, so this list is a module constant.
 */
export const replyRemarkPlugins: RemarkPlugins = [
  ...Object.values(defaultRemarkPlugins),
  remarkBreaks,
];
